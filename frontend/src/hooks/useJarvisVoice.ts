import { useCallback, useEffect, useRef, useState } from 'react';
import { vinceApi } from '../services/api';

interface SpeechRecResult {
  isFinal: boolean;
  0: { transcript: string };
}

interface SpeechRecEvent {
  resultIndex: number;
  results: ArrayLike<SpeechRecResult>;
}

interface SpeechRecInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecEvent) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecCtor = new () => SpeechRecInstance;

export type WakePhase = 'OFF' | 'STANDBY' | 'LISTENING' | 'THINKING' | 'SPEAKING';

export interface VoiceHistoryItem {
  id: string;
  heard: string;
  reply: string;
  latencyMs: number;
  timestamp: string;
}

const JARVIS_PREFS_KEY = 'vince_jarvis_voice_prefs_v1';

const WAKE_REGEX = /\b(?:hey\s+|ok(?:ay)?\s+|hello\s+)?(vince|vinz|wince|vincent)\b/i;

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/#+\s*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[_~>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreJarvisVoice(v: SpeechSynthesisVoice): number {
  const name = v.name.toLowerCase();
  const lang = v.lang.toLowerCase();
  let score = 0;
  // Prefer calm British/English male voices reminiscent of Jarvis
  if (lang.startsWith('en-gb')) score += 40;
  else if (lang.startsWith('en-us') || lang.startsWith('en')) score += 20;
  if (name.includes('natural')) score += 25;
  if (name.includes('online')) score += 10;
  if (/\b(ryan|george|thomas|daniel|brian|guy|christopher|eric|david|mark|alex|arthur|alfie)\b/.test(name)) {
    score += 35;
  }
  if (/\b(zira|aria|jenny|libby|sonia|susan|hazel|female)\b/.test(name)) {
    score -= 25;
  }
  return score;
}

function playArcChime(kind: 'wake' | 'ack' | 'stop') {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;

    if (kind === 'wake') {
      // Crisp futuristic dual-tone ascending Arc-Reactor chime
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.16);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.start(now);
      osc.stop(now + 0.25);
    } else if (kind === 'ack') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.15);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.12);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.16);
    }
    window.setTimeout(() => ctx.close().catch(() => {}), 400);
  } catch {
    // Web Audio blocked until user gesture
  }
}

export function useJarvisVoice(opts: {
  onCommand: (spokenText: string) => Promise<string>;
  verifySpeaker?: () => { ok: boolean; score: number };
}) {
  const { onCommand, verifySpeaker } = opts;
  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;
  const verifySpeakerRef = useRef(verifySpeaker);
  verifySpeakerRef.current = verifySpeaker;

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [sapiVoices, setSapiVoices] = useState<string[]>([]);
  const [selectedVoiceName, setSelectedVoiceName] = useState<string>(() => {
    try {
      return JSON.parse(localStorage.getItem(JARVIS_PREFS_KEY) || '{}').voice ?? '';
    } catch {
      return '';
    }
  });
  const [rate, setRate] = useState<number>(() => {
    try {
      const n = Number(JSON.parse(localStorage.getItem(JARVIS_PREFS_KEY) || '{}').rate);
      return Number.isFinite(n) && n >= 0.7 && n <= 1.35 ? n : 0.97;
    } catch {
      return 0.97;
    }
  });
  const [pitch, setPitch] = useState<number>(() => {
    try {
      const n = Number(JSON.parse(localStorage.getItem(JARVIS_PREFS_KEY) || '{}').pitch);
      return Number.isFinite(n) && n >= 0.65 && n <= 1.25 ? n : 0.86;
    } catch {
      return 0.86;
    }
  });
  const [engine, setEngine] = useState<'auto' | 'sapi'>(() => {
    try {
      return JSON.parse(localStorage.getItem(JARVIS_PREFS_KEY) || '{}').engine === 'sapi'
        ? 'sapi'
        : 'auto';
    } catch {
      return 'auto';
    }
  });

  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [wakePhase, setWakePhase] = useState<WakePhase>('OFF');
  const [speaking, setSpeaking] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const [lastConfidence, setLastConfidence] = useState<number | null>(null);
  const [lastSttMs, setLastSttMs] = useState<number | null>(null);
  const [sttModel, setSttModel] = useState<'base.en' | 'small.en'>('base.en');
  const [proactiveEnabled, setProactiveEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<VoiceHistoryItem[]>([]);
  const processedEventIdsRef = useRef<Set<string>>(new Set());

  const recRef = useRef<SpeechRecInstance | null>(null);
  const wakeEnabledRef = useRef(false);
  const speakingRef = useRef(false);
  const thinkingRef = useRef(false);
  const awaitingCommandUntilRef = useRef(0);
  const lastWakeTsRef = useRef(0);
  const restartTimerRef = useRef<number | null>(null);

  useEffect(() => {
    localStorage.setItem(
      JARVIS_PREFS_KEY,
      JSON.stringify({ voice: selectedVoiceName, rate, pitch, engine }),
    );
  }, [selectedVoiceName, rate, pitch, engine]);

  // Discover browser/WebView2 voices + backend Windows SAPI voices
  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const load = () => {
        const list = window.speechSynthesis.getVoices();
        if (list.length > 0) {
          const sorted = [...list].sort((a, b) => scoreJarvisVoice(b) - scoreJarvisVoice(a));
          setVoices(sorted);
          setSelectedVoiceName((prev) => prev || sorted[0].name);
        }
      };
      load();
      window.speechSynthesis.onvoiceschanged = load;
    }
    vinceApi
      .listSapiVoices()
      .then((res) => setSapiVoices(res.voices))
      .catch(() => {});
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    speakingRef.current = false;
    setSpeaking(false);
    setWakePhase(wakeEnabledRef.current ? 'STANDBY' : 'OFF');
  }, []);

  const speak = useCallback(
    async (rawText: string) => {
      const text = stripMarkdownForSpeech(rawText);
      if (!text) return;

      // Always cancel prior playback
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      speakingRef.current = true;
      setSpeaking(true);
      setWakePhase('SPEAKING');
      setError(null);

      const useBrowser =
        engine === 'auto' &&
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        voices.length > 0;

      if (useBrowser) {
        await new Promise<void>((resolve) => {
          const utter = new SpeechSynthesisUtterance(text);
          const pick =
            voices.find((v) => v.name === selectedVoiceName) ??
            voices[0];
          if (pick) utter.voice = pick;
          utter.rate = rate;
          utter.pitch = pitch;
          utter.volume = 1;
          utter.onend = () => resolve();
          utter.onerror = () => resolve();
          window.speechSynthesis.speak(utter);
        });
        speakingRef.current = false;
        setSpeaking(false);
        setWakePhase(wakeEnabledRef.current ? 'STANDBY' : 'OFF');
        return;
      }

      // 100% local Windows SAPI fallback (David/George male voice, silent process)
      try {
        const sapiRate = Math.round((rate - 1) * 8) - 1;
        const pref = sapiVoices.find((n) => n === selectedVoiceName);
        await vinceApi.speakSapi(text, pref, sapiRate);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'TTS playback failed.');
      } finally {
        speakingRef.current = false;
        setSpeaking(false);
        setWakePhase(wakeEnabledRef.current ? 'STANDBY' : 'OFF');
      }
    },
    [engine, pitch, rate, sapiVoices, selectedVoiceName, voices],
  );

  const handleRecognizedCommand = useCallback(
    async (spoken: string) => {
      const clean = spoken.trim();
      if (!clean || thinkingRef.current) return;

      if (/^(stop|quiet|silence|cancel|shut up)\b/i.test(clean)) {
        playArcChime('stop');
        stopSpeaking();
        return;
      }

      // Owner voiceprint gate (blocks unauthorized speakers when enrolled & enabled)
      if (verifySpeakerRef.current) {
        const check = verifySpeakerRef.current();
        if (!check.ok) {
          const msg = `Voiceprint rejected (similarity ${(check.score * 100).toFixed(0)}%). Access denied.`;
          setError(msg);
          setHistory((prev) => [
            {
              id: `${Date.now()}`,
              heard: `[BLOCKED] ${clean}`,
              reply: msg,
              latencyMs: 0,
              timestamp: new Date().toLocaleTimeString(),
            },
            ...prev.slice(0, 19),
          ]);
          playArcChime('stop');
          await speak('Voice not recognized. Access denied.');
          return;
        }
      }

      thinkingRef.current = true;
      setWakePhase('THINKING');
      setLastHeard(clean);
      const t0 = performance.now();
      try {
        const reply = await onCommandRef.current(clean);
        const ms = Math.round(performance.now() - t0);
        setHistory((prev) => [
          {
            id: `${Date.now()}`,
            heard: clean,
            reply: reply.slice(0, 420),
            latencyMs: ms,
            timestamp: new Date().toLocaleTimeString(),
          },
          ...prev.slice(0, 19),
        ]);
        await speak(reply);
        if (awaitingCommandUntilRef.current > 0) {
          // Give the user a full 30s AFTER VINCE finishes speaking to reply naturally.
          awaitingCommandUntilRef.current = Date.now() + 30000;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach local model.';
        setError(msg);
        await speak('I encountered an error processing that request.');
      } finally {
        thinkingRef.current = false;
        setWakePhase(wakeEnabledRef.current ? 'STANDBY' : 'OFF');
      }
    },
    [speak, stopSpeaking],
  );

  const startWakeListener = useCallback(() => {
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setError('Speech recognition is not supported by this WebView.');
      wakeEnabledRef.current = false;
      setWakeEnabled(false);
      setWakePhase('OFF');
      return;
    }

    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (ev) => {
      let interim = '';
      let finalChunk = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        const t = r[0]?.transcript ?? '';
        if (r.isFinal) finalChunk += ` ${t}`;
        else interim += ` ${t}`;
      }

      const live = `${interim} ${finalChunk}`.trim();
      if (!live) return;

      // Barge-in: saying "Vince stop" immediately interrupts speech
      if (speakingRef.current && WAKE_REGEX.test(live) && /\b(stop|quiet|cancel|pause)\b/i.test(live)) {
        playArcChime('stop');
        stopSpeaking();
        return;
      }

      // Don't self-trigger from VINCE's own voice
      if (speakingRef.current || thinkingRef.current) return;

      const finalText = finalChunk.trim();
      if (!finalText) {
        // Show early wake chime on interim detection (debounced)
        if (WAKE_REGEX.test(interim) && Date.now() - lastWakeTsRef.current > 2500) {
          lastWakeTsRef.current = Date.now();
          awaitingCommandUntilRef.current = Date.now() + 8000;
          setWakePhase('LISTENING');
          playArcChime('wake');
        }
        return;
      }

      setLastHeard(finalText);
      const match = WAKE_REGEX.exec(finalText);
      if (match) {
        const after = finalText.slice((match.index ?? 0) + match[0].length).replace(/^[,.\s]+/, '').trim();
        awaitingCommandUntilRef.current = 0;
        if (after.length >= 2) {
          playArcChime('ack');
          void handleRecognizedCommand(after);
        } else {
          // User said only "Vince" -> open 8-second follow-up command window
          awaitingCommandUntilRef.current = Date.now() + 8000;
          setWakePhase('LISTENING');
          playArcChime('wake');
          void speak('Yes, I am listening.');
        }
        return;
      }

      if (Date.now() < awaitingCommandUntilRef.current) {
        awaitingCommandUntilRef.current = 0;
        playArcChime('ack');
        void handleRecognizedCommand(finalText);
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        setError('Microphone permission denied. Allow mic access to use "Vince" wake word.');
        wakeEnabledRef.current = false;
        setWakeEnabled(false);
        setWakePhase('OFF');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        setError(`Wake listener note: ${ev.error}`);
      }
    };

    rec.onend = () => {
      recRef.current = null;
      if (wakeEnabledRef.current) {
        restartTimerRef.current = window.setTimeout(() => {
          if (wakeEnabledRef.current) startWakeListener();
        }, 350);
      }
    };

    try {
      rec.start();
      recRef.current = rec;
      setWakePhase('STANDBY');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start wake listener.');
    }
  }, [handleRecognizedCommand, speak, stopSpeaking]);

  /** Consumes real offline Whisper `VOICE_TRANSCRIPT` events (`conf|stt_ms|text`) streamed over SSE. */
  const ingestTranscriptEvent = useCallback(
    (eventId: string, payload: string) => {
      if (processedEventIdsRef.current.has(eventId)) return;
      processedEventIdsRef.current.add(eventId);
      if (processedEventIdsRef.current.size > 150) {
        const first = processedEventIdsRef.current.values().next().value;
        if (first) processedEventIdsRef.current.delete(first);
      }

      const parts = payload.split('|');
      const conf = Number(parts[0]) || 0;
      let sttMs = 0;
      let text = '';
      if (parts.length >= 3) {
        sttMs = Number(parts[1]) || 0;
        text = parts.slice(2).join('|').trim();
      } else {
        text = parts.slice(1).join('|').trim();
      }
      if (!text) return;

      setLastHeard(text);
      if (conf > 0) setLastConfidence(conf);
      if (sttMs > 0) setLastSttMs(sttMs);

      if (!wakeEnabledRef.current) return;

      // Barge-in stop command
      if (speakingRef.current && /\b(stop|quiet|cancel|pause)\b/i.test(text)) {
        playArcChime('stop');
        stopSpeaking();
        return;
      }
      if (speakingRef.current || thinkingRef.current) return;

      const match = WAKE_REGEX.exec(text);
      if (match) {
        const after = text
          .slice((match.index ?? 0) + match[0].length)
          .replace(/^[,.\s]+/, '')
          .trim();
        // Keep natural back-and-forth flow alive for 30s!
        awaitingCommandUntilRef.current = Date.now() + 30000;
        if (after.length >= 2) {
          playArcChime('ack');
          void handleRecognizedCommand(after);
        } else {
          setWakePhase('LISTENING');
          playArcChime('wake');
          void speak('Yeah, I am right here.');
        }
        return;
      }

      // Natural conversation flow: user can keep talking for 30s without repeating "Vince"!
      if (Date.now() < awaitingCommandUntilRef.current) {
        awaitingCommandUntilRef.current = Date.now() + 30000;
        playArcChime('ack');
        void handleRecognizedCommand(text);
      }
    },
    [handleRecognizedCommand, speak, stopSpeaking],
  );

  const toggleWakeWord = useCallback(() => {
    if (wakeEnabledRef.current) {
      wakeEnabledRef.current = false;
      setWakeEnabled(false);
      setWakePhase('OFF');
      if (restartTimerRef.current != null) window.clearTimeout(restartTimerRef.current);
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
      recRef.current = null;
      void vinceApi.stopVoiceListener().catch(() => {});
      playArcChime('stop');
    } else {
      wakeEnabledRef.current = true;
      setWakeEnabled(true);
      setWakePhase('STANDBY');
      setError(null);
      playArcChime('wake');
      // Primary engine: persistent warm faster-whisper INT8 daemon (~0.76s steady-state!)
      vinceApi
        .startVoiceListener(sttModel)
        .then(() => {
          setError(null);
        })
        .catch(() => {
          startWakeListener();
        });
    }
  }, [startWakeListener, sttModel]);

  useEffect(() => {
    return () => {
      wakeEnabledRef.current = false;
      if (restartTimerRef.current != null) window.clearTimeout(restartTimerRef.current);
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
      void vinceApi.stopVoiceListener().catch(() => {});
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  return {
    voices,
    sapiVoices,
    selectedVoiceName,
    setSelectedVoiceName,
    rate,
    setRate,
    pitch,
    setPitch,
    engine,
    setEngine,
    wakeEnabled,
    wakePhase,
    toggleWakeWord,
    ingestTranscriptEvent,
    speaking,
    speak,
    stopSpeaking,
    lastHeard,
    lastConfidence,
    lastSttMs,
    sttModel,
    setSttModel,
    proactiveEnabled,
    setProactiveEnabled,
    error,
    history,
    playChime: () => playArcChime('wake'),
  };
}
