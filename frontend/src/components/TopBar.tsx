import { Mic, MicOff, PanelRight, ShieldAlert } from 'lucide-react';
import type { WakePhase } from '../hooks/useJarvisVoice';
import type { SystemHealth } from '../types/vince';

interface TopBarProps {
  connected: boolean;
  health: SystemHealth | null;
  selectedModel: string;
  pendingApprovals: number;
  wakeEnabled: boolean;
  wakePhase: WakePhase;
  onToggleWake: () => void;
  onToggleContext: () => void;
}

export function TopBar({
  connected,
  health,
  selectedModel,
  pendingApprovals,
  wakeEnabled,
  wakePhase,
  onToggleWake,
  onToggleContext,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <polygon
              points="12,2 21,7 21,17 12,22 3,17 3,7"
              stroke={connected ? '#10B981' : '#637384'}
              strokeWidth="1.5"
            />
            <circle cx="12" cy="12" r="3.2" fill={connected ? '#22D3EE' : '#637384'} />
          </svg>
        </span>
        <span>VINCE</span>
      </div>

      <div className="topbar-meta">
        <button
          type="button"
          className={`status-pill wake-pill${wakeEnabled ? ` is-on phase-${wakePhase.toLowerCase()}` : ''}`}
          onClick={onToggleWake}
          title={
            wakeEnabled
              ? 'Wake word active — say "Vince" followed by your command (click to turn off)'
              : 'Click to enable hands-free "Vince" wake word'
          }
          aria-pressed={wakeEnabled}
        >
          {wakeEnabled ? <Mic size={11} /> : <MicOff size={11} />}
          <span>{wakeEnabled ? `WAKE: ${wakePhase}` : 'SAY "VINCE"'}</span>
        </button>
        <span className="status-pill">
          <span className={`status-dot ${connected ? 'ok' : 'err'}`} />
          <span>{connected ? 'Rust Core Online' : 'Backend Offline'}</span>
        </span>
        <span className="status-pill">
          <span className={`status-dot ${health?.ollama_online ? 'cyan' : 'warn'}`} />
          <span>{health?.ollama_online ? selectedModel || 'Ollama Ready' : 'Model Offline'}</span>
        </span>
        {pendingApprovals > 0 && (
          <span className="status-pill" style={{ borderColor: 'rgba(245, 158, 11, 0.45)', color: '#fde68a' }}>
            <ShieldAlert size={12} />
            <span>{pendingApprovals} approval{pendingApprovals === 1 ? '' : 's'}</span>
          </span>
        )}
        <button
          type="button"
          className="btn btn-icon"
          onClick={onToggleContext}
          title="Toggle contextual panel"
          aria-label="Toggle contextual panel"
        >
          <PanelRight size={16} />
        </button>
      </div>
    </header>
  );
}
