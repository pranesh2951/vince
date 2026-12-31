import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Cpu,
  FolderLock,
  Globe,
  GraduationCap,
  HeartHandshake,
  Lock,
  Mic,
  MicOff,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Workflow,
} from 'lucide-react';
import type { DerivedAuraState } from '../hooks/useAuraEvents';
import type { WakePhase } from '../hooks/useJarvisVoice';
import type { AuraEvent, NavId, SystemHealth, TaskRecord } from '../types/vince';

export type OrbitModuleId =
  | 'manager'
  | 'emotion'
  | 'teacher'
  | 'research'
  | 'voice'
  | 'automation'
  | 'n8n'
  | 'files'
  | 'resources'
  | 'brain';

interface OrbitNodeSpec {
  id: OrbitModuleId;
  label: string;
  sublabel: string;
  angleDeg: number; // 0 = right, -90 = top
  requiresPermission: boolean;
  icon: typeof Bot;
  color: string;
  matchCapabilities: string[];
  navTarget?: NavId;
}

const ORBIT_NODES: OrbitNodeSpec[] = [
  {
    id: 'manager',
    label: 'Personal Assistant',
    sublabel: '+ Manager',
    angleDeg: -50,
    requiresPermission: false,
    icon: UserCheck,
    color: '#10b981',
    matchCapabilities: ['orchestrator', 'manager'],
  },
  {
    id: 'emotion',
    label: 'Biggychan',
    sublabel: 'Companion',
    angleDeg: -102,
    requiresPermission: false,
    icon: HeartHandshake,
    color: '#34d399',
    matchCapabilities: ['emotion', 'biggychan'],
  },
  {
    id: 'teacher',
    label: 'Smart Teacher',
    sublabel: 'AI Tutor',
    angleDeg: -152,
    requiresPermission: false,
    icon: GraduationCap,
    color: '#2dd4bf',
    matchCapabilities: ['learning'],
    navTarget: 'learning',
  },
  {
    id: 'research',
    label: 'Research Assistant',
    sublabel: 'Smart Websearch',
    angleDeg: 168,
    requiresPermission: false,
    icon: Globe,
    color: '#38bdf8',
    matchCapabilities: ['research'],
    navTarget: 'research',
  },
  {
    id: 'voice',
    label: 'Proactive Voice',
    sublabel: '+ Live Chat',
    angleDeg: 122,
    requiresPermission: false,
    icon: Mic,
    color: '#22d3ee',
    matchCapabilities: ['voice'],
    navTarget: 'voice',
  },
  {
    id: 'automation',
    label: 'Automation',
    sublabel: 'Workflows',
    angleDeg: 78,
    requiresPermission: false,
    icon: Workflow,
    color: '#10b981',
    matchCapabilities: ['automation'],
    navTarget: 'automation',
  },
  {
    id: 'files',
    label: 'Files & Folders',
    sublabel: 'Permission On Demand',
    angleDeg: 32,
    requiresPermission: true,
    icon: FolderLock,
    color: '#f59e0b',
    matchCapabilities: ['memory', 'developer'],
    navTarget: 'developer',
  },
  {
    id: 'resources',
    label: 'Computer Resources',
    sublabel: 'CPU · RAM · Terminal',
    angleDeg: -8,
    requiresPermission: true,
    icon: Cpu,
    color: '#f59e0b',
    matchCapabilities: ['self', 'system', 'developer'],
    navTarget: 'system',
  },
];

function hexToRgba(hex: string, a: number): string {
  const c = hex.replace('#', '');
  const r = parseInt(c.slice(0, 2), 16) || 16;
  const g = parseInt(c.slice(2, 4), 16) || 185;
  const b = parseInt(c.slice(4, 6), 16) || 129;
  return `rgba(${r},${g},${b},${a})`;
}

interface LivingOrbitHubProps {
  connected: boolean;
  sseConnected: boolean;
  health: SystemHealth | null;
  tasks: TaskRecord[];
  aura: DerivedAuraState;
  sseEvents: AuraEvent[];
  brainMode: 'local' | 'api';
  activeModelLabel: string;
  voiceLockEnabled: boolean;
  wakeEnabled: boolean;
  wakePhase: WakePhase;
  pendingApprovals: number;
  micStream: MediaStream | null;
  onToggleWake: () => void;
  onOpenNode: (id: OrbitModuleId) => void;
  onOpenClassicView: () => void;
}

/**
 * Full-viewport living Core + 8 orbital function nodes implementing the owner's handwritten
 * VINCE architecture & dashboard sketch:
 *   "Voice first focused communication as partner and be a living thing not as generic chatbot"
 */
export function LivingOrbitHub({
  connected,
  sseConnected,
  health,
  tasks,
  aura,
  sseEvents,
  brainMode,
  activeModelLabel,
  voiceLockEnabled,
  wakeEnabled,
  wakePhase,
  pendingApprovals,
  micStream,
  onToggleWake,
  onOpenNode,
  onOpenClassicView,
}: LivingOrbitHubProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef(0);
  const auraRef = useRef(aura);
  auraRef.current = aura;
  const [pulseTick, setPulseTick] = useState(0);

  // Determine which orbital nodes are actively communicating with the Central Core right now
  const activeNodeIds = useMemo(() => {
    const active = new Set<OrbitModuleId>();
    const now = Date.now();
    if (wakePhase === 'LISTENING' || wakePhase === 'SPEAKING') active.add('voice');
    if (pendingApprovals > 0) {
      active.add('files');
      active.add('resources');
    }
    if (aura.activeCapability) {
      for (const n of ORBIT_NODES) {
        if (n.matchCapabilities.includes(aura.activeCapability)) active.add(n.id);
      }
    }
    for (const ev of sseEvents.slice(0, 6)) {
      if (now - new Date(ev.timestamp).getTime() > 9000) continue;
      if (ev.capability === 'automation') {
        active.add('automation');
        active.add('n8n');
      }
      if (ev.capability === 'emotion') active.add('emotion');
      if (ev.capability === 'voice') active.add('voice');
      if (ev.capability === 'research') active.add('research');
      if (ev.capability === 'learning') active.add('teacher');
      if (ev.capability === 'memory' || ev.capability === 'developer') active.add('files');
      if (ev.capability === 'system' || ev.capability === 'self') active.add('resources');
    }
    for (const t of tasks.slice(0, 5)) {
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.state)) continue;
      if (t.intent.includes('research')) active.add('research');
      if (t.intent.includes('learning')) active.add('teacher');
      if (t.intent.includes('n8n')) {
        active.add('automation');
        active.add('n8n');
      }
      if (t.intent.includes('terminal') || t.intent.includes('developer')) active.add('resources');
    }
    return active;
  }, [aura.activeCapability, pendingApprovals, sseEvents, tasks, wakePhase, pulseTick]);

  // Periodically decay live beam glow after 9s
  useEffect(() => {
    const id = window.setInterval(() => setPulseTick((x) => x + 1), 3000);
    return () => window.clearInterval(id);
  }, []);

  // Real microphone audio reactivity
  useEffect(() => {
    if (!micStream || wakePhase !== 'LISTENING') {
      audioRef.current = 0;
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
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i];
        audioRef.current = Math.min(1, sum / (buf.length * 130));
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    } catch {
      audioRef.current = 0;
    }
    return () => {
      cancelAnimationFrame(raf);
      ctx?.close().catch(() => {});
    };
  }, [micStream, wakePhase]);

  // Living Central Brain Canvas2D animation (smooth 60fps on AMD Ryzen 5 iGPU)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pts = Array.from({ length: 46 }, (_, i) => {
      const golden = Math.PI * (3 - Math.sqrt(5));
      const y = 1 - (i / 45) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      return { x: Math.cos(theta) * r, y, z: Math.sin(theta) * r, phase: i * 0.7 };
    });
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i].x - pts[j].x;
        const dy = pts[i].y - pts[j].y;
        const dz = pts[i].z - pts[j].z;
        if (dx * dx + dy * dy + dz * dz < 0.5) edges.push([i, j]);
      }
    }

    let raf = 0;
    let rotY = 0;
    let last = performance.now();
    const render = (ts: number) => {
      if (document.hidden) {
        raf = requestAnimationFrame(render);
        return;
      }
      const dt = Math.min(0.05, (ts - last) / 1000);
      last = ts;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(200, Math.round(rect.width));
      const h = Math.max(200, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const st = auraRef.current;
      const audio = audioRef.current;
      const t = ts * 0.001;
      rotY += dt * (0.28 + st.intensity * 0.35 + audio * 0.9);
      const cx = w / 2;
      const cy = h / 2;
      const breath = 1 + Math.sin(t * 2.1) * 0.035 + audio * 0.1;
      const r = Math.min(w, h) * 0.35 * breath;

      // Ambient organic halo
      const halo = ctx.createRadialGradient(cx, cy, r * 0.08, cx, cy, r * 1.45);
      halo.addColorStop(0, hexToRgba(st.color, 0.38 + audio * 0.25));
      halo.addColorStop(0.45, hexToRgba(st.secondaryColor, 0.14));
      halo.addColorStop(1, 'rgba(7,10,13,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Living rotating neural membrane
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const rotX = 0.3 + Math.sin(t * 0.5) * 0.14;
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const proj = pts.map((p) => {
        const x1 = p.x * cosY - p.z * sinY;
        const z1 = p.z * cosY + p.x * sinY;
        const y2 = p.y * cosX - z1 * sinX;
        const z2 = z1 * cosX + p.y * sinX;
        const wPulse = 1 + Math.sin(t * 3 + p.phase) * 0.045 * st.intensity + audio * 0.12;
        return { sx: cx + x1 * r * wPulse, sy: cy + y2 * r * wPulse, d: Math.max(0.15, (z2 + 1.4) / 2.4) };
      });

      ctx.lineWidth = 0.9;
      for (let i = 0; i < edges.length; i++) {
        const a = proj[edges[i][0]];
        const b = proj[edges[i][1]];
        const pulse = Math.max(0, Math.sin(t * 3.8 + i * 0.45)) * 0.35;
        ctx.strokeStyle = hexToRgba(i % 2 === 0 ? st.color : st.secondaryColor, Math.min(0.92, (a.d + b.d) * 0.25 + pulse * st.intensity));
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
      for (const p of proj) {
        ctx.fillStyle = hexToRgba(p.d > 0.72 ? '#eef2f6' : st.color, 0.3 + p.d * 0.7);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, 1.3 + p.d * 2.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Inner living iris
      const iris = r * (0.34 + audio * 0.16);
      ctx.strokeStyle = hexToRgba('#eef2f6', 0.85);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, iris, 0, Math.PI * 2);
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-t * 0.7);
      for (let i = 0; i < 8; i++) {
        const a0 = (i / 8) * Math.PI * 2;
        ctx.strokeStyle = hexToRgba(i % 2 === 0 ? st.color : st.secondaryColor, 0.85);
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(0, 0, iris * 1.24, a0 + 0.1, a0 + Math.PI / 4 - 0.14);
        ctx.stroke();
      }
      ctx.restore();

      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Orbit geometry in percentage coordinates around (50, 50)
  const rx = 38.5;
  const ry = 37.5;
  const autoNode = ORBIT_NODES.find((n) => n.id === 'automation')!;
  const autoRad = (autoNode.angleDeg * Math.PI) / 180;
  const autoX = 50 + Math.cos(autoRad) * rx;
  const autoY = 50 + Math.sin(autoRad) * ry;
  const n8nX = autoX - 10.5;
  const n8nY = autoY + 1.5;

  const latestEvent = sseEvents[0];
  const firewallAlert = pendingApprovals > 0;

  return (
    <div className="orbit-stage" role="main" aria-label="VINCE Living Orbital Dashboard">
      {/* Subtle minimal top corner controls */}
      <div className="orbit-topbar">
        <div className="orbit-brand">
          <span className={`status-dot ${connected ? 'ok' : 'err'}`} />
          <strong>VINCE</strong>
          <span className="orbit-brand-sub">
            {sseConnected ? 'LIVE' : connected ? 'ONLINE' : 'OFFLINE'} · {brainMode === 'api' ? 'API BRAIN' : activeModelLabel || 'LOCAL AI'}
          </span>
        </div>

        <div className="orbit-top-actions">
          <button
            type="button"
            className={`orbit-chip${voiceLockEnabled ? ' is-ok' : ''}`}
            onClick={() => onOpenNode('voice')}
            title="Firewall: Voice detection for execution"
          >
            <ShieldCheck size={12} />
            {voiceLockEnabled ? 'Voice Firewall ON' : 'Firewall: Click-Gated'}
          </button>
          <button
            type="button"
            className="orbit-chip"
            onClick={onOpenClassicView}
            title="Open full module workspace"
          >
            All Modules
          </button>
        </div>
      </div>

      {/* SVG Radial Connectors, Dashed Firewall Ring, & Live Energy Beams */}
      <svg className="orbit-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <filter id="beamGlow">
            <feGaussianBlur stdDeviation="0.55" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Dashed Firewall boundary circle right around Central Brain (from sketch!) */}
        <circle
          cx="50"
          cy="50"
          r="19.5"
          fill="none"
          stroke={firewallAlert ? 'rgba(245, 158, 11, 0.85)' : voiceLockEnabled ? 'rgba(16, 185, 129, 0.55)' : 'rgba(34, 211, 238, 0.35)'}
          strokeWidth="0.32"
          strokeDasharray="1.6 1.2"
          className="orbit-firewall-ring"
        />

        {/* Connectors from Central Brain to all 8 orbital function nodes */}
        {ORBIT_NODES.map((node) => {
          const rad = (node.angleDeg * Math.PI) / 180;
          const x2 = 50 + Math.cos(rad) * rx;
          const y2 = 50 + Math.sin(rad) * ry;
          const isActive = activeNodeIds.has(node.id);
          return (
            <g key={node.id}>
              <line
                x1="50"
                y1="50"
                x2={x2}
                y2={y2}
                stroke={isActive ? node.color : node.requiresPermission ? 'rgba(245,158,11,0.28)' : 'rgba(148,163,184,0.22)'}
                strokeWidth={isActive ? '0.55' : '0.24'}
                strokeDasharray={node.requiresPermission && !isActive ? '1.1 0.9' : undefined}
                filter={isActive ? 'url(#beamGlow)' : undefined}
              />
              {isActive && (
                <line
                  x1="50"
                  y1="50"
                  x2={x2}
                  y2={y2}
                  stroke="#eef2f6"
                  strokeWidth="0.45"
                  strokeDasharray="2.2 4.5"
                  className="orbit-beam-pulse"
                />
              )}
            </g>
          );
        })}

        {/* Sub-branch line: Automation -> N8N */}
        <line
          x1={autoX}
          y1={autoY}
          x2={n8nX}
          y2={n8nY}
          stroke={activeNodeIds.has('n8n') ? '#f97316' : 'rgba(148,163,184,0.34)'}
          strokeWidth={activeNodeIds.has('n8n') ? '0.5' : '0.22'}
        />
      </svg>

      {/* Firewall ring caption matching sketch */}
      <div className={`orbit-firewall-label${firewallAlert ? ' is-alert' : ''}`}>
        {firewallAlert
          ? `Permission Required (${pendingApprovals}) · Firewall Holding`
          : 'Firewall · Voice Lock + Permission On Demand'}
      </div>

      {/* Central Living Brain Core */}
      <button
        type="button"
        className="orbit-core-btn"
        onClick={() => onOpenNode('brain')}
        title="Click to switch Central Brain (Local AI Model or API Key)"
        aria-label="Central Brain Core — click to configure local AI model or API key"
      >
        <canvas ref={canvasRef} className="orbit-core-canvas" />
        <div className="orbit-core-caption">
          <span className="orbit-core-title">CENTRAL BRAIN</span>
          <span className="orbit-core-state" style={{ color: aura.color }}>
            {wakePhase !== 'OFF' && wakePhase !== 'STANDBY' ? wakePhase : aura.state}
          </span>
          <span className="orbit-core-model">
            {brainMode === 'api' ? 'API Key' : activeModelLabel || 'AI Model'}
          </span>
        </div>
      </button>

      {/* 8 Circular Orbital Function Nodes */}
      {ORBIT_NODES.map((node) => {
        const Icon = node.icon;
        const rad = (node.angleDeg * Math.PI) / 180;
        const left = 50 + Math.cos(rad) * rx;
        const top = 50 + Math.sin(rad) * ry;
        const isActive = activeNodeIds.has(node.id);
        return (
          <button
            key={node.id}
            type="button"
            className={`orbit-node${isActive ? ' is-active' : ''}${node.requiresPermission ? ' is-gated' : ''}`}
            style={{
              left: `${left}%`,
              top: `${top}%`,
              ['--node-color' as string]: node.color,
            }}
            onClick={() => onOpenNode(node.id)}
          >
            <div className="orbit-node-ring">
              <Icon size={20} strokeWidth={1.7} />
              {node.requiresPermission && (
                <span className="orbit-lock-badge" title="Requires permission on demand">
                  <Lock size={9} />
                </span>
              )}
              {isActive && <span className="orbit-live-dot" />}
            </div>
            <span className="orbit-node-label">{node.label}</span>
            <span className="orbit-node-sub">
              {node.id === 'resources' && health?.cpu_usage_pct != null
                ? `CPU ${health.cpu_usage_pct.toFixed(0)}% · Terminal`
                : node.sublabel}
            </span>
          </button>
        );
      })}

      {/* Dedicated orbiting n8n sub-node attached to Automation (straight from sketch!) */}
      <button
        type="button"
        className={`orbit-subnode-n8n${activeNodeIds.has('n8n') ? ' is-active' : ''}`}
        style={{ left: `${n8nX}%`, top: `${n8nY}%` }}
        onClick={() => onOpenNode('n8n')}
        title="n8n Workflow Automation Webhook"
      >
        <Sparkles size={11} />
        <span>n8n</span>
      </button>

      {/* Bottom Voice-First Partner Dock */}
      <div className="orbit-voice-dock">
        <button
          type="button"
          className={`orbit-mic-orb${wakeEnabled ? ' is-on' : ''}`}
          onClick={onToggleWake}
          title={wakeEnabled ? 'Disable "Vince" wake word' : 'Enable living "Vince" voice partner'}
          aria-pressed={wakeEnabled}
        >
          {wakeEnabled ? <Mic size={20} /> : <MicOff size={20} />}
        </button>
        <div className="orbit-dock-text">
          <div className="orbit-dock-main">
            {wakeEnabled
              ? wakePhase === 'LISTENING'
                ? 'Listening to you...'
                : wakePhase === 'THINKING'
                  ? 'Thinking with you...'
                  : wakePhase === 'SPEAKING'
                    ? 'Speaking...'
                    : 'Voice Partner Ready — say "Vince"'
              : latestEvent
                ? latestEvent.summary
                : 'Click the mic orb to talk, or click any bubble around the Core'}
          </div>
          <div className="orbit-dock-sub">
            Voice-first living partner · Local-first &amp; permission-gated
          </div>
        </div>
        <button
          type="button"
          className="orbit-chip"
          onClick={() => onOpenNode('voice')}
        >
          Chat &amp; Voice
        </button>
        {pendingApprovals > 0 && (
          <button
            type="button"
            className="orbit-chip is-warn"
            onClick={() => onOpenNode('manager')}
          >
            Approve ({pendingApprovals})
          </button>
        )}
      </div>
    </div>
  );
}
