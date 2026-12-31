import { useCallback, useEffect, useRef, useState } from 'react';

const VOICEPRINT_KEY = 'vince_owner_voiceprint_v1';

interface StoredVoiceprint {
  vector: number[];
  samples: number;
  threshold: number;
  enabled: boolean;
  enrolledAt: string;
}

const BAND_COUNT = 20;
const MIN_VOICE_ENERGY = 0.045;

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
  if (norm < 1e-8) return vec.map(() => 0);
  return vec.map((x) => x / norm);
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom < 1e-8 ? 0 : dot / denom;
}

/**
 * Extracts a 24-dim local acoustic speaker signature (20 log-spaced vocal bands 85Hz-4kHz +
 * spectral centroid + flatness + ZCR + fundamental ratio).
 * Note: This is a local acoustic convenience filter, NOT cryptographic biometric authentication.
 */
function extractFrameEmbedding(
  freqData: Float32Array,
  timeData: Uint8Array,
  sampleRate: number,
): { vec: number[]; energy: number } {
  const nyquist = sampleRate / 2;
  const binHz = nyquist / freqData.length;

  // Time-domain RMS energy & zero-crossing rate
  let sqSum = 0;
  let zc = 0;
  for (let i = 0; i < timeData.length; i++) {
    const s = (timeData[i] - 128) / 128;
    sqSum += s * s;
    if (i > 0) {
      const prev = (timeData[i - 1] - 128) / 128;
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) zc++;
    }
  }
  const energy = Math.sqrt(sqSum / timeData.length);
  const zcr = zc / timeData.length;

  // 20 log-spaced vocal bands from 85 Hz to 4000 Hz
  const fMin = 85;
  const fMax = 4000;
  const bands: number[] = [];
  let weightedFreq = 0;
  let magSum = 0;
  let logMagSum = 0;
  let fundamentalSum = 0;
  let totalVocalBins = 0;

  for (let b = 0; b < BAND_COUNT; b++) {
    const loHz = fMin * Math.pow(fMax / fMin, b / BAND_COUNT);
    const hiHz = fMin * Math.pow(fMax / fMin, (b + 1) / BAND_COUNT);
    const i0 = Math.max(1, Math.floor(loHz / binHz));
    const i1 = Math.min(freqData.length - 1, Math.max(i0, Math.ceil(hiHz / binHz)));
    let sum = 0;
    for (let i = i0; i <= i1; i++) {
      // Convert dB (-100..0) to linear magnitude proxy
      const mag = Math.pow(10, Math.max(-100, freqData[i]) / 20);
      sum += mag;
      const hz = i * binHz;
      weightedFreq += mag * hz;
      magSum += mag;
      logMagSum += Math.log(mag + 1e-6);
      if (hz >= 85 && hz <= 255) fundamentalSum += mag;
      totalVocalBins++;
    }
    const avg = sum / Math.max(1, i1 - i0 + 1);
    bands.push(Math.log1p(avg * 100));
  }

  const centroid = magSum > 1e-8 ? weightedFreq / magSum / fMax : 0;
  const geoMean = Math.exp(logMagSum / Math.max(1, totalVocalBins));
  const arithMean = magSum / Math.max(1, totalVocalBins);
  const flatness = arithMean > 1e-8 ? Math.min(1, geoMean / arithMean) : 0;
  const fundRatio = magSum > 1e-8 ? fundamentalSum / magSum : 0;

  const raw = [...bands, centroid * 2.2, flatness * 1.5, zcr * 4.0, fundRatio * 2.5];
  return { vec: l2Normalize(raw), energy };
}

function loadStored(): StoredVoiceprint | null {
  try {
    const raw = localStorage.getItem(VOICEPRINT_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as StoredVoiceprint;
    if (!Array.isArray(p.vector) || p.vector.length !== BAND_COUNT + 4) return null;
    return p;
  } catch {
    return null;
  }
}

export function useVoiceprint() {
  const [stored, setStored] = useState<StoredVoiceprint | null>(() => loadStored());
  const [enrolling, setEnrolling] = useState(false);
  const [enrollProgress, setEnrollProgress] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [enrollStatus, setEnrollStatus] = useState<string | null>(null);
  const [lastScore, setLastScore] = useState<number | null>(null);
  const [lastDecision, setLastDecision] = useState<'ALLOW' | 'REJECT' | null>(null);

  const monitorCtxRef = useRef<AudioContext | null>(null);
  const monitorStreamRef = useRef<MediaStream | null>(null);
  const rollingRef = useRef<Array<{ vec: number[]; ts: number }>>([]);
  const rafRef = useRef<number>(0);

  const persist = useCallback((next: StoredVoiceprint | null) => {
    setStored(next);
    if (!next) localStorage.removeItem(VOICEPRINT_KEY);
    else localStorage.setItem(VOICEPRINT_KEY, JSON.stringify(next));
  }, []);

  /** Records a 2.5s active-speech sample and folds it into the owner's local voiceprint. */
  const enrollSample = useCallback(async () => {
    setEnrolling(true);
    setEnrollProgress(0);
    setEnrollStatus('Speak clearly for 2.5 seconds (e.g., "Vince, confirm my voice signature")...');
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.5;
      src.connect(analyser);

      const freq = new Float32Array(analyser.frequencyBinCount);
      const time = new Uint8Array(analyser.fftSize);
      const frames: number[][] = [];
      const started = performance.now();
      const durationMs = 2600;

      await new Promise<void>((resolve) => {
        const tick = () => {
          const pct = Math.min(100, ((performance.now() - started) / durationMs) * 100);
          setEnrollProgress(pct);
          analyser.getFloatFrequencyData(freq);
          analyser.getByteTimeDomainData(time);
          const { vec, energy } = extractFrameEmbedding(freq, time, ctx!.sampleRate);
          setMicLevel(Math.min(100, Math.round(energy * 420)));
          if (energy >= MIN_VOICE_ENERGY) {
            frames.push(vec);
          }
          if (pct >= 100) resolve();
          else window.setTimeout(tick, 50);
        };
        tick();
      });

      if (frames.length < 5) {
        setEnrollStatus('Not enough speech captured — speak slightly louder and try again.');
        return;
      }

      const avg = new Array(BAND_COUNT + 4).fill(0);
      for (const f of frames) {
        for (let i = 0; i < avg.length; i++) avg[i] += f[i];
      }
      const normalized = l2Normalize(avg.map((v) => v / frames.length));

      const prev = loadStored();
      let merged = normalized;
      let count = 1;
      if (prev) {
        merged = l2Normalize(
          prev.vector.map((v, i) => (v * prev.samples + normalized[i]) / (prev.samples + 1)),
        );
        count = prev.samples + 1;
      }
      persist({
        vector: merged,
        samples: count,
        threshold: prev?.threshold ?? 0.84,
        enabled: true,
        enrolledAt: new Date().toISOString(),
      });
      setEnrollStatus(`Enrolled sample #${count} (${frames.length} voiced frames). Owner Voice Lock enabled.`);
    } catch (err) {
      setEnrollStatus(
        err instanceof Error ? `Microphone error: ${err.message}` : 'Unable to capture voice sample.',
      );
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
      setEnrolling(false);
      setMicLevel(0);
    }
  }, [persist]);

  /** Starts lightweight rolling voiceprint buffering while Wake Word is enabled. */
  const startMonitor = useCallback(async () => {
    if (monitorCtxRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.45;
      src.connect(analyser);
      const freq = new Float32Array(analyser.frequencyBinCount);
      const time = new Uint8Array(analyser.fftSize);
      monitorStreamRef.current = stream;
      monitorCtxRef.current = ctx;

      const sample = () => {
        if (!monitorCtxRef.current) return;
        analyser.getFloatFrequencyData(freq);
        analyser.getByteTimeDomainData(time);
        const { vec, energy } = extractFrameEmbedding(freq, time, ctx.sampleRate);
        const now = Date.now();
        if (energy >= MIN_VOICE_ENERGY) {
          rollingRef.current.push({ vec, ts: now });
        }
        // Keep last 4 seconds of voiced frames
        if (rollingRef.current.length > 80) {
          rollingRef.current = rollingRef.current.filter((f) => now - f.ts < 4000);
        }
        rafRef.current = window.setTimeout(sample, 80) as unknown as number;
      };
      sample();
    } catch {
      // silent fallback if mic busy
    }
  }, []);

  const stopMonitor = useCallback(() => {
    if (rafRef.current) window.clearTimeout(rafRef.current);
    rafRef.current = 0;
    monitorStreamRef.current?.getTracks().forEach((t) => t.stop());
    monitorStreamRef.current = null;
    monitorCtxRef.current?.close().catch(() => {});
    monitorCtxRef.current = null;
    rollingRef.current = [];
  }, []);

  /** Checks recent speaker's acoustic voiceprint against enrolled owner template. */
  const verifyOwner = useCallback((): { ok: boolean; score: number } => {
    if (!stored || !stored.enabled) {
      return { ok: true, score: 1 };
    }
    const now = Date.now();
    const recent = rollingRef.current.filter((f) => now - f.ts < 3500);
    if (recent.length < 3) {
      // Not enough acoustic samples buffered yet — fail closed for safety
      setLastScore(0);
      setLastDecision('REJECT');
      return { ok: false, score: 0 };
    }
    const avg = new Array(BAND_COUNT + 4).fill(0);
    for (const f of recent) {
      for (let i = 0; i < avg.length; i++) avg[i] += f.vec[i];
    }
    const liveVec = l2Normalize(avg.map((v) => v / recent.length));
    const score = cosineSimilarity(liveVec, stored.vector);
    setLastScore(score);
    const ok = score >= stored.threshold;
    setLastDecision(ok ? 'ALLOW' : 'REJECT');
    return { ok, score };
  }, [stored]);

  const setEnabled = useCallback(
    (enabled: boolean) => {
      if (!stored) return;
      persist({ ...stored, enabled });
    },
    [persist, stored],
  );

  const setThreshold = useCallback(
    (threshold: number) => {
      if (!stored) return;
      persist({ ...stored, threshold: Math.max(0.65, Math.min(0.96, threshold)) });
    },
    [persist, stored],
  );

  const clearVoiceprint = useCallback(() => {
    persist(null);
    setLastScore(null);
    setLastDecision(null);
    setEnrollStatus('Owner voiceprint cleared.');
  }, [persist]);

  useEffect(() => {
    return () => stopMonitor();
  }, [stopMonitor]);

  return {
    enrolled: Boolean(stored),
    enabled: Boolean(stored?.enabled),
    samples: stored?.samples ?? 0,
    threshold: stored?.threshold ?? 0.84,
    enrolling,
    enrollProgress,
    micLevel,
    enrollStatus,
    lastScore,
    lastDecision,
    enrollSample,
    startMonitor,
    stopMonitor,
    verifyOwner,
    setEnabled,
    setThreshold,
    clearVoiceprint,
  };
}
