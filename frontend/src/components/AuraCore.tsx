import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Radio,
  Sliders,
  Square,
  X,
} from 'lucide-react';
import type { DerivedAuraState } from '../hooks/useAuraEvents';
import type {
  AuraEvent,
  CapabilityInfo,
  ModelInfo,
  SystemHealth,
  TaskRecord,
} from '../types/vince';

export type AuraQuality = 'low' | 'balanced' | 'high';

interface AuraCoreProps {
  connected: boolean;
  sseConnected: boolean;
  health: SystemHealth | null;
  tasks: TaskRecord[];
  selectedModel: string;
  models: ModelInfo[];
  onSelectModel: (id: string) => void;
  aura: DerivedAuraState;
  sseEvents: AuraEvent[];
  micActive: boolean;
  micStream: MediaStream | null;
  onToggleMic: () => void;
  onFocusCommand: () => void;
  onCancelTask: (id: string) => void;
  onNavigate?: (nav: 'intelligence' | 'voice' | 'research' | 'developer' | 'learning' | 'memory' | 'automation' | 'system') => void;
}

const DEFAULT_TOPOLOGY: Array<{ id: string; name: string; status: string }> = [
  { id: 'orchestrator', name: 'Orchestrator', status: 'ONLINE' },
  { id: 'model_router', name: 'Router', status: 'ONLINE' },
  { id: 'memory', name: 'Memory', status: 'ONLINE' },
  { id: 'research', name: 'Research', status: 'ONLINE' },
  { id: 'developer', name: 'Developer', status: 'ONLINE' },
  { id: 'learning', name: 'Learning', status: 'ONLINE' },
  { id: 'voice', name: 'Voice', status: 'ONLINE' },
  { id: 'multimodal', name: 'Vision', status: 'ONLINE' },
  { id: 'automation', name: 'Automation', status: 'ONLINE' },
  { id: 'security', name: 'Security', status: 'ONLINE' },
  { id: 'self', name: 'System', status: 'ONLINE' },
];

const STATUS_DOT: Record<string, string> = {
  ONLINE: '#10b981',
  DEGRADED: '#f59e0b',
  OFFLINE: '#64748b',
  NOT_IMPLEMENTED: '#334155',
};

interface SphereNode {
  x: number;
  y: number;
  z: number;
  phase: number;
}

function generateFibonacciSphere(count: number): SphereNode[] {
  const pts: SphereNode[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / Math.max(1, count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    pts.push({
      x: Math.cos(theta) * radius,
      y,
      z: Math.sin(theta) * radius,
      phase: (i * 1.618) % (Math.PI * 2),
    });
  }
  return pts;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 16;
  const g = parseInt(clean.slice(2, 4), 16) || 185;
  const b = parseInt(clean.slice(4, 6), 16) || 129;
  return `rgba(${r},${g},${b},${alpha})`;
}

export function AuraCore({
  connected,
  sseConnected,
  health,
  tasks,
  selectedModel,
  models,
  onSelectModel,
  aura,
  sseEvents,
  micActive,
  micStream,
  onToggleMic,
  onFocusCommand,
  onCancelTask,
  onNavigate,
}: AuraCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const parallaxRef = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const audioLevelRef = useRef(0);
  const holdTimerRef = useRef<number | null>(null);
  const auraRef = useRef(aura);
  auraRef.current = aura;

  const [expanded, setExpanded] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [quality, setQuality] = useState<AuraQuality>(() => {
    const saved = localStorage.getItem('vince_aura_quality');
    return saved === 'low' || saved === 'balanced' || saved === 'high' ? saved : 'balanced';
  });
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    const saved = localStorage.getItem('vince_aura_reduced_motion');
    if (saved != null) return saved === '1';
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  });
  const [canvasOk, setCanvasOk] = useState(true);

  useEffect(() => {
    localStorage.setItem('vince_aura_quality', quality);
  }, [quality]);

  useEffect(() => {
    localStorage.setItem('vince_aura_reduced_motion', reducedMotion ? '1' : '0');
  }, [reducedMotion]);

  const activeTasks = useMemo(
    () => tasks.filter((t) => !['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.state)).slice(0, 6),
    [tasks],
  );

  const selectedTask = useMemo(
    () => (selectedTaskId ? tasks.find((t) => t.id === selectedTaskId) ?? null : null),
    [selectedTaskId, tasks],
  );

  const topology = useMemo(() => {
    const caps: CapabilityInfo[] = health?.capabilities ?? [];
    const byId = new Map(caps.map((c) => [c.id, c]));
    return DEFAULT_TOPOLOGY.map((node) => {
      if (node.id === 'orchestrator' || node.id === 'security') {
        return { ...node, status: connected ? 'ONLINE' : 'OFFLINE' };
      }
      if (node.id === 'model_router') {
        return { ...node, status: health?.ollama_online ? 'ONLINE' : 'OFFLINE' };
      }
      const match = byId.get(node.id);
      return match
        ? { id: node.id, name: node.name, status: match.status }
        : { ...node, status: connected ? node.status : 'OFFLINE' };
    });
  }, [connected, health]);

  // Real microphone amplitude analyser when LISTENING
  useEffect(() => {
    if (!micActive || !micStream) {
      audioLevelRef.current = 0;
      return;
    }
    let ctx: AudioContext | null = null;
    let raf = 0;
    try {
      ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(micStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        audioLevelRef.current = Math.min(1, sum / (data.length * 140));
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    } catch {
      audioLevelRef.current = 0;
    }
    return () => {
      cancelAnimationFrame(raf);
      ctx?.close().catch(() => {});
      audioLevelRef.current = 0;
    };
  }, [micActive, micStream]);

  // Dismiss context menu on outside click or Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setSelectedTaskId(null);
        setExpanded(false);
      }
    };
    const onClick = () => setContextMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, []);

  // GPU-lightweight 3D-projected Canvas2D neural-geometric sphere (Ryzen 5 iGPU optimized)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCanvasOk(false);
      return;
    }

    const nodeCount = quality === 'low' ? 28 : quality === 'balanced' ? 52 : 76;
    const particleCount = quality === 'low' ? 14 : quality === 'balanced' ? 28 : 44;
    const nodes = generateFibonacciSphere(nodeCount);
    const particles = Array.from({ length: particleCount }, (_, i) => ({
      angle: (i / particleCount) * Math.PI * 2,
      elev: ((i * 7) % 11 - 5) * 0.14,
      speed: 0.16 + ((i * 13) % 10) * 0.025,
      dist: 1.18 + ((i * 5) % 8) * 0.06,
      size: 0.9 + ((i * 3) % 3) * 0.45,
    }));

    // Precompute neighbor neural edges once (zero per-frame O(n^2) distance scan)
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x;
        const dy = nodes[i].y - nodes[j].y;
        const dz = nodes[i].z - nodes[j].z;
        if (dx * dx + dy * dy + dz * dz < (quality === 'high' ? 0.34 : 0.48)) {
          edges.push([i, j]);
        }
      }
    }

    let raf = 0;
    let rotY = 0;
    let rotX = 0.25;
    let lastTs = performance.now();
    let hidden = document.hidden;

    const onVis = () => {
      hidden = document.hidden;
    };
    document.addEventListener('visibilitychange', onVis);

    const drawFrame = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(180, Math.round(rect.width));
      const h = Math.max(180, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const st = auraRef.current;
      const audio = audioLevelRef.current;
      const motionMult = reducedMotion ? 0.08 : 1;
      const speed = (0.28 + st.intensity * 0.42 + audio * 0.9) * motionMult;
      if (!hidden) {
        rotY += dt * speed;
        rotX = 0.26 + Math.sin(ts * 0.0005 * motionMult) * 0.14;
      }

      // Smooth mouse parallax
      const p = parallaxRef.current;
      p.x += (p.tx - p.x) * 0.08;
      p.y += (p.ty - p.y) * 0.08;

      const cx = w / 2 + p.x * 12;
      const cy = h / 2 - 16 + p.y * 9;
      const breath = reducedMotion
        ? 1
        : 1 + Math.sin(ts * 0.0018 * (0.8 + st.intensity * 0.5)) * 0.028 + audio * 0.08;
      const baseR = Math.min(w * 0.23, h * 0.265) * zoom * breath;
      const tSec = ts * 0.001 * motionMult;

      // 1. Deep atmospheric halo (restrained emerald/cyan, no washed-out neon)
      const grad = ctx.createRadialGradient(cx, cy, baseR * 0.05, cx, cy, baseR * 2.15);
      grad.addColorStop(0, hexToRgba(st.color, 0.28 + audio * 0.2));
      grad.addColorStop(0.32, hexToRgba(st.secondaryColor, 0.12));
      grad.addColorStop(0.68, hexToRgba(st.color, 0.03));
      grad.addColorStop(1, 'rgba(7, 10, 13, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * 2.15, 0, Math.PI * 2);
      ctx.fill();

      // Subtle crosshair hairlines extending outward to anchor the core at exact center
      ctx.strokeStyle = 'rgba(148,163,184,0.09)';
      ctx.lineWidth = 1;
      const chInner = baseR * 1.62;
      const chOuter = Math.min(w, h) * 0.49;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.beginPath();
        ctx.moveTo(cx + dx * chInner, cy + dy * chInner);
        ctx.lineTo(cx + dx * Math.max(chInner + 14, chOuter), cy + dy * Math.max(chInner + 14, chOuter));
        ctx.stroke();
      }

      // 2. Outer calibrated degree ring + 72 precision ticks
      const outerR = baseR * 1.54;
      ctx.strokeStyle = 'rgba(148,163,184,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const major = i % 6 === 0;
        const mid = i % 3 === 0;
        const innerTick = outerR + (major ? 2 : 3);
        const outerTick = outerR + (major ? 12 : mid ? 7 : 4.5);
        ctx.strokeStyle = major
          ? hexToRgba(st.color, 0.55)
          : mid
            ? 'rgba(148,163,184,0.32)'
            : 'rgba(148,163,184,0.12)';
        ctx.lineWidth = major ? 1.4 : 0.8;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * innerTick, cy + Math.sin(a) * innerTick);
        ctx.lineTo(cx + Math.cos(a) * outerTick, cy + Math.sin(a) * outerTick);
        ctx.stroke();
      }

      // Cardinal degree markings when stage is large enough (kept clear of HUD labels)
      if (w >= 540) {
        ctx.fillStyle = 'rgba(148,163,184,0.45)';
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const labelR = outerR + 18;
        const cardinals: Array<[number, string]> = [
          [-Math.PI / 2, '000°'],
          [0, '090°'],
          [Math.PI, '270°'],
        ];
        for (const [ang, txt] of cardinals) {
          ctx.fillText(txt, cx + Math.cos(ang) * labelR, cy + Math.sin(ang) * labelR);
        }
      }

      // 3. Asymmetric segmented OUTER ARC brackets (rotating clockwise)
      const segOuterR = baseR * 1.42;
      const outerSpin = tSec * (0.28 + st.intensity * 0.18);
      for (let s = 0; s < 3; s++) {
        const start = outerSpin + (s * Math.PI * 2) / 3;
        const span = 0.72 + (s === 0 ? 0.35 : 0);
        ctx.strokeStyle = hexToRgba(s === 1 ? st.secondaryColor : st.color, s === 0 ? 0.85 : 0.45);
        ctx.lineWidth = s === 0 ? 2.6 : 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, segOuterR, start, start + span);
        ctx.stroke();
      }
      ctx.lineCap = 'butt';

      // 4. Counter-rotating MID ENERGY ARC ring (dashed precision telemetry arc)
      const midArcR = baseR * 1.24;
      const midSpin = -tSec * (0.42 + st.intensity * 0.25);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(midSpin);
      ctx.strokeStyle = hexToRgba(st.secondaryColor, 0.38 + audio * 0.25);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([12, 8, 3, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, midArcR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Twin high-energy arc calipers flanking the sphere
      ctx.strokeStyle = hexToRgba(st.color, 0.78);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, midArcR - 6, -0.45, 0.45);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, midArcR - 6, Math.PI - 0.45, Math.PI + 0.45);
      ctx.stroke();
      ctx.restore();

      // 5. Concentric 3D tilted gyro orbital rings with luminous tracer heads
      for (let ring = 0; ring < 2; ring++) {
        const rx = baseR * (1.14 + ring * 0.14);
        const ry = rx * (ring === 0 ? 0.32 : 0.48);
        const tilt = (ring === 0 ? 0.36 : -0.62) + Math.sin(tSec * 0.35 + ring) * 0.09;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tilt);
        ctx.strokeStyle = hexToRgba(ring === 0 ? st.color : st.secondaryColor, 0.34 + audio * 0.2);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Orbiting bright tracer node on each gyro ring
        const orbA = tSec * (ring === 0 ? 0.9 : -0.68) + ring * 2.1;
        const ox = Math.cos(orbA) * rx;
        const oy = Math.sin(orbA) * ry;
        ctx.fillStyle = ring === 0 ? '#eef2f6' : st.secondaryColor;
        ctx.beginPath();
        ctx.arc(ox, oy, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = hexToRgba(ring === 0 ? st.color : st.secondaryColor, 0.28);
        ctx.beginPath();
        ctx.arc(ox, oy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 6. Project 3D Fibonacci neural sphere
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX + p.y * 0.25);
      const sinX = Math.sin(rotX + p.y * 0.25);

      const projected = nodes.map((n) => {
        const x1 = n.x * cosY - n.z * sinY;
        const z1 = n.z * cosY + n.x * sinY;
        const y2 = n.y * cosX - z1 * sinX;
        const z2 = z1 * cosX + n.y * sinX;
        const depth = (z2 + 1.4) / 2.4;
        const pulse =
          1 + Math.sin(tSec * 2.8 + n.phase) * 0.042 * st.intensity + audio * 0.12;
        return {
          sx: cx + x1 * baseR * pulse,
          sy: cy + y2 * baseR * pulse,
          z: z2,
          depth: Math.max(0.15, Math.min(1, depth)),
        };
      });

      // 7. Organic neural pathways (edges)
      ctx.lineWidth = 0.85;
      for (let i = 0; i < edges.length; i++) {
        const [aIdx, bIdx] = edges[i];
        const a = projected[aIdx];
        const b = projected[bIdx];
        const avgD = (a.depth + b.depth) * 0.5;
        const energyWave =
          st.state === 'IDLE'
            ? Math.max(0, Math.sin(tSec * 1.4 + i * 0.45)) * 0.1
            : Math.max(0, Math.sin(tSec * 4.2 + i * 0.5)) * 0.3;
        const alpha = (avgD * 0.32 + energyWave * st.intensity * 0.6) * (0.68 + audio * 0.7);
        ctx.strokeStyle = hexToRgba(i % 3 === 0 ? st.secondaryColor : st.color, Math.min(0.9, alpha));
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }

      // 8. Layered Arc Reactor Central Core (radial segments + glowing iris)
      const coreR = baseR * (0.38 + audio * 0.14);
      const coreGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, coreR * 1.65);
      coreGrad.addColorStop(0, hexToRgba('#eef2f6', 0.82));
      coreGrad.addColorStop(0.22, hexToRgba(st.color, 0.75));
      coreGrad.addColorStop(0.55, hexToRgba(st.secondaryColor, 0.24));
      coreGrad.addColorStop(1, 'rgba(7, 10, 13, 0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 1.65, 0, Math.PI * 2);
      ctx.fill();

      // 12 radial aperture arc wedges inside the core
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-tSec * 0.55);
      for (let i = 0; i < 12; i++) {
        const a0 = (i / 12) * Math.PI * 2;
        ctx.strokeStyle = hexToRgba(i % 2 === 0 ? st.color : st.secondaryColor, i % 2 === 0 ? 0.85 : 0.45);
        ctx.lineWidth = i % 2 === 0 ? 2.4 : 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, coreR * 0.96, a0 + 0.08, a0 + (Math.PI * 2) / 12 - 0.12);
        ctx.stroke();
      }
      ctx.restore();

      // Inner counter-rotating hexagonal lock ring
      ctx.strokeStyle = hexToRgba('#eef2f6', 0.78);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + rotY * 0.65;
        const hx = cx + Math.cos(ang) * (coreR * 0.62);
        const hy = cy + Math.sin(ang) * (coreR * 0.62);
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
      ctx.stroke();

      // Crisp inner focal ring
      ctx.strokeStyle = hexToRgba(st.secondaryColor, 0.92);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 0.28, 0, Math.PI * 2);
      ctx.stroke();

      // 9. Neural surface nodes (depth-shaded)
      for (const n of projected) {
        const r = 1.15 + n.depth * 2.1;
        ctx.fillStyle = hexToRgba(n.z > 0.35 ? '#eef2f6' : st.color, 0.26 + n.depth * 0.72);
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 10. Bounded orbiting neural particles
      for (const pt of particles) {
        const a = pt.angle + tSec * 0.48 * pt.speed * (1 + st.intensity * 0.65);
        const pr = baseR * pt.dist * 1.12;
        const px = cx + Math.cos(a) * pr;
        const py = cy + Math.sin(a) * pr * 0.62 + pt.elev * baseR;
        ctx.fillStyle = hexToRgba(pt.size > 1.2 ? st.secondaryColor : st.color, 0.42 + audio * 0.4);
        ctx.beginPath();
        ctx.arc(px, py, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }

      // 11. Real voice amplitude pulse ring when LISTENING
      if (audio > 0.02) {
        ctx.strokeStyle = hexToRgba('#22d3ee', 0.35 + audio * 0.55);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * (1.06 + audio * 0.5), 0, Math.PI * 2);
        ctx.stroke();
      }

      if (!hidden) {
        raf = requestAnimationFrame(drawFrame);
      }
    };

    raf = requestAnimationFrame(drawFrame);
    const intervalFallback = window.setInterval(() => {
      if (!hidden && !raf) raf = requestAnimationFrame(drawFrame);
    }, 500);

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(intervalFallback);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [quality, reducedMotion, zoom]);

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    parallaxRef.current.tx = Math.max(-1, Math.min(1, nx));
    parallaxRef.current.ty = Math.max(-1, Math.min(1, ny));
  }

  function handlePointerDown() {
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      onToggleMic();
      holdTimerRef.current = null;
    }, 450);
  }

  function handlePointerUp() {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (!expanded) return;
    e.preventDefault();
    setZoom((z) => Math.max(0.75, Math.min(1.45, z - e.deltaY * 0.0008)));
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onFocusCommand();
    } else if (e.key.toLowerCase() === 'e') {
      e.preventDefault();
      setExpanded((v) => !v);
    }
  }

  const coreStageBody = (
    <div
      ref={wrapRef}
      className={`aura-canvas-stage${expanded ? ' is-expanded' : ''}`}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => {
        parallaxRef.current.tx = 0;
        parallaxRef.current.ty = 0;
        handlePointerUp();
      }}
      onClick={() => onFocusCommand()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setExpanded((v) => !v);
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onContextMenu={handleContextMenu}
      onWheel={handleWheel}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="button"
      aria-label={`VINCE Aura Core state ${aura.state}. Click to focus command bar, double-click to expand, hold for push-to-talk, right-click for controls.`}
    >
      {canvasOk ? (
        <canvas ref={canvasRef} className="aura-canvas" />
      ) : (
        <div className="aura-fallback-svg" style={{ borderColor: aura.color }}>
          <div style={{ color: aura.color }}>{aura.state}</div>
        </div>
      )}

      {/* Subtle corner reticles framing the centered arc core */}
      <span className="aura-reticle tl" aria-hidden="true" />
      <span className="aura-reticle tr" aria-hidden="true" />
      <span className="aura-reticle bl" aria-hidden="true" />
      <span className="aura-reticle br" aria-hidden="true" />

      {/* Minimal live HUD flanking the sphere (desktop only, never obscures the arc) */}
      {!expanded && (
        <>
          <div className="aura-hud-flank left" style={{ pointerEvents: 'none' }}>
            <div className="aura-hud-item">
              <span className="aura-hud-k">CPU</span>
              <span className="aura-hud-v">
                {health?.cpu_usage_pct != null ? `${health.cpu_usage_pct.toFixed(1)}%` : '--'}
              </span>
            </div>
            <div className="aura-hud-item">
              <span className="aura-hud-k">RAM</span>
              <span className="aura-hud-v">
                {health?.ram_used_mb != null && health?.ram_total_mb != null
                  ? `${(health.ram_used_mb / 1024).toFixed(1)}/${(health.ram_total_mb / 1024).toFixed(0)}G`
                  : '--'}
              </span>
            </div>
            <div className="aura-hud-item">
              <span className="aura-hud-k">DISK</span>
              <span className="aura-hud-v">
                {health?.disk_free_gb != null ? `${health.disk_free_gb.toFixed(0)} GB` : '--'}
              </span>
            </div>
          </div>

          <div className="aura-hud-flank right" style={{ pointerEvents: 'none' }}>
            <div className="aura-hud-item right">
              <span className="aura-hud-k">MODEL</span>
              <span className="aura-hud-v">{health?.ollama_online ? selectedModel || 'Auto' : 'OFFLINE'}</span>
            </div>
            <div className="aura-hud-item right">
              <span className="aura-hud-k">CORE</span>
              <span className="aura-hud-v">{health?.database_ok ? 'SQLITE OK' : 'OFFLINE'}</span>
            </div>
            <div className="aura-hud-item right">
              <span className="aura-hud-k">TASKS</span>
              <span className="aura-hud-v">{activeTasks.length} active</span>
            </div>
          </div>
        </>
      )}

      {/* Center live readout */}
      <div className="aura-center-hud" style={{ pointerEvents: 'none' }}>
        <div className="aura-state-pill" style={{ color: aura.color, borderColor: hexToRgba(aura.color, 0.5) }}>
          {aura.state}
        </div>
        <div className="aura-sub-hud">{aura.reason}</div>
      </div>

      {/* Real Task Orbit indicators (strictly real active task IDs) */}
      {activeTasks.map((t, i) => {
        const angle = (i / Math.max(1, activeTasks.length)) * Math.PI * 2 - Math.PI / 2;
        const left = 50 + Math.cos(angle) * 40;
        const top = 50 + Math.sin(angle) * 38;
        return (
          <button
            key={t.id}
            type="button"
            className="aura-task-orbit"
            style={{ left: `${left}%`, top: `${top}%` }}
            title={`${t.state}: ${t.prompt}`}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedTaskId(t.id);
            }}
          >
            <span className="aura-orbit-dot" style={{ background: t.state === 'WAITING_FOR_APPROVAL' ? '#f59e0b' : '#22d3ee' }} />
            <span className="aura-orbit-label">{t.id.slice(0, 6)}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <section className="core-stage aura-section" aria-label="VINCE Aura Core">
        <div className="section-head" style={{ marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 className="section-title">Aura Core</h2>
            <span className={`badge ${sseConnected ? 'ok' : connected ? 'cyan' : 'err'}`}>
              <Radio size={10} /> {sseConnected ? 'SSE LIVE' : connected ? 'POLLING' : 'OFFLINE'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="btn btn-icon"
              title={micActive ? 'Stop push-to-talk' : 'Start push-to-talk'}
              aria-label={micActive ? 'Stop microphone' : 'Start microphone'}
              onClick={onToggleMic}
            >
              {micActive ? <MicOff size={13} color="#f43f5e" /> : <Mic size={13} />}
            </button>
            <button
              type="button"
              className="btn btn-icon"
              title="Expand Aura Core Control Panel (or double-click)"
              aria-label="Expand Aura Core"
              onClick={() => setExpanded(true)}
            >
              <Maximize2 size={13} />
            </button>
          </div>
        </div>

        {!expanded && coreStageBody}

        {/* Live Neural Topology strip */}
        <div className="aura-topology-strip" aria-label="Live capability topology">
          {topology.map((node) => {
            const isActive = aura.activeCapability === node.id || (node.id === 'self' && aura.state === 'MONITORING');
            return (
              <button
                key={node.id}
                type="button"
                className={`aura-topo-node${isActive ? ' active' : ''}`}
                title={`${node.name}: ${node.status}`}
                onClick={() => {
                  const map: Record<string, 'intelligence' | 'voice' | 'research' | 'developer' | 'learning' | 'memory' | 'automation' | 'system'> = {
                    orchestrator: 'intelligence',
                    model_router: 'intelligence',
                    memory: 'memory',
                    research: 'research',
                    developer: 'developer',
                    learning: 'learning',
                    voice: 'voice',
                    multimodal: 'research',
                    automation: 'automation',
                    security: 'automation',
                    self: 'system',
                  };
                  onNavigate?.(map[node.id] ?? 'system');
                }}
              >
                <span className="aura-topo-dot" style={{ background: STATUS_DOT[node.status] ?? '#64748b' }} />
                <span>{node.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Expanded Core Control Panel Modal */}
      {expanded && (
        <div className="aura-modal-backdrop" role="dialog" aria-label="Expanded Aura Core Control Panel">
          <div className="aura-modal">
            <div className="aura-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Activity size={16} color={aura.color} />
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}>VINCE Aura Core Control</span>
                <span className="badge cyan">{aura.state}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setExpanded(false)}>
                  <Minimize2 size={13} /> Collapse
                </button>
              </div>
            </div>

            <div className="aura-modal-grid">
              <div className="aura-modal-stage">
                {coreStageBody}
                <div className="aura-hint-bar">
                  Click: Command bar · Hold: Push-to-talk · Scroll: Zoom ({Math.round(zoom * 100)}%) · Esc: Close
                </div>
              </div>

              <div className="aura-control-col">
                <div className="aura-ctrl-card">
                  <div className="cell-label">Intelligence &amp; Model Route</div>
                  <select
                    className="form-input"
                    style={{ marginTop: 6 }}
                    value={selectedModel}
                    onChange={(e) => onSelectModel(e.target.value)}
                    disabled={!models.length}
                  >
                    {models.length === 0 ? (
                      <option value="">Ollama offline</option>
                    ) : (
                      models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} ({m.size_gb != null ? `${m.size_gb.toFixed(1)} GB` : 'remote'})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="aura-ctrl-card">
                  <div className="cell-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Sliders size={11} /> Visualization Controls
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    {(['low', 'balanced', 'high'] as AuraQuality[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        className={`btn${quality === q ? ' btn-primary' : ''}`}
                        style={{ flex: 1, fontSize: 11, padding: '4px 6px' }}
                        onClick={() => setQuality(q)}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={reducedMotion}
                      onChange={(e) => setReducedMotion(e.target.checked)}
                    />
                    Reduced motion (iGPU / accessibility)
                  </label>
                </div>

                <div className="aura-ctrl-card">
                  <div className="cell-label">Live Telemetry</div>
                  <div className="aura-kv">
                    <span>CPU</span>
                    <span>{health?.cpu_usage_pct != null ? `${health.cpu_usage_pct.toFixed(1)}%` : 'n/a'}</span>
                  </div>
                  <div className="aura-kv">
                    <span>RAM</span>
                    <span>
                      {health?.ram_used_mb != null && health?.ram_total_mb != null
                        ? `${(health.ram_used_mb / 1024).toFixed(1)} / ${(health.ram_total_mb / 1024).toFixed(1)} GB`
                        : 'n/a'}
                    </span>
                  </div>
                  <div className="aura-kv">
                    <span>Disk free</span>
                    <span>{health?.disk_free_gb != null ? `${health.disk_free_gb.toFixed(1)} GB` : 'n/a'}</span>
                  </div>
                  <div className="aura-kv">
                    <span>SSE stream</span>
                    <span>{sseConnected ? 'Connected' : 'Reconnecting'}</span>
                  </div>
                </div>

                <div className="aura-ctrl-card" style={{ flex: 1, minHeight: 140, overflowY: 'auto' }}>
                  <div className="cell-label">Real-Time Core Events ({sseEvents.length})</div>
                  {sseEvents.length === 0 ? (
                    <div className="section-meta" style={{ marginTop: 6 }}>
                      Waiting for live events from /api/events...
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 6 }}>
                      {sseEvents.slice(0, 12).map((ev) => (
                        <div key={ev.id} className="aura-event-row">
                          <span className="badge">{ev.event_type}</span>
                          <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{ev.summary}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Selected Orbit Task Drawer */}
      {selectedTask && (
        <div className="aura-task-popover" role="dialog" aria-label="Task details">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="badge cyan">{selectedTask.state}</span>
            <button type="button" className="btn btn-icon" onClick={() => setSelectedTaskId(null)}>
              <X size={13} />
            </button>
          </div>
          <div style={{ fontSize: 12, fontWeight: 600, marginTop: 6 }}>{selectedTask.prompt}</div>
          <div className="data-row-sub">ID: {selectedTask.id} · {selectedTask.intent}</div>
          {!['COMPLETED', 'FAILED', 'CANCELLED'].includes(selectedTask.state) && (
            <button
              type="button"
              className="btn btn-danger"
              style={{ marginTop: 8, width: '100%', justifyContent: 'center' }}
              onClick={() => {
                onCancelTask(selectedTask.id);
                setSelectedTaskId(null);
              }}
            >
              <Square size={12} /> Cancel Task
            </button>
          )}
        </div>
      )}

      {/* Right-click Core Control Menu */}
      {contextMenu && (
        <div
          className="aura-ctx-menu"
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 200), top: Math.min(contextMenu.y, window.innerHeight - 200) }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={() => { setExpanded(true); setContextMenu(null); }}>
            Expand Core View
          </button>
          <button type="button" onClick={() => { onFocusCommand(); setContextMenu(null); }}>
            Focus Command Bar
          </button>
          <button type="button" onClick={() => { onToggleMic(); setContextMenu(null); }}>
            {micActive ? 'Stop Push-to-Talk' : 'Start Push-to-Talk'}
          </button>
          <button type="button" onClick={() => { setReducedMotion((v) => !v); setContextMenu(null); }}>
            {reducedMotion ? 'Enable Full Motion' : 'Enable Reduced Motion'}
          </button>
          <button type="button" onClick={() => { setZoom(1); setContextMenu(null); }}>
            Reset Zoom
          </button>
        </div>
      )}
    </>
  );
}
