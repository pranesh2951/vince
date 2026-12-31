import { useEffect, useMemo, useRef, useState } from 'react';
import { API_BASE } from '../services/api';
import type {
  ApprovalItem,
  AuraEvent,
  AuraStateName,
  SystemHealth,
  TaskRecord,
} from '../types/vince';

export interface DerivedAuraState {
  state: AuraStateName;
  reason: string;
  activeCapability: string | null;
  color: string;
  secondaryColor: string;
  intensity: number; // 0.35 .. 1.6
}

export const AURA_STATE_META: Record<
  AuraStateName,
  { color: string; secondary: string; intensity: number; label: string }
> = {
  IDLE: { color: '#10b981', secondary: '#22d3ee', intensity: 0.45, label: 'IDLE' },
  LISTENING: { color: '#22d3ee', secondary: '#10b981', intensity: 1.25, label: 'LISTENING' },
  THINKING: { color: '#22d3ee', secondary: '#34d399', intensity: 1.15, label: 'THINKING' },
  RESEARCHING: { color: '#38bdf8', secondary: '#10b981', intensity: 1.05, label: 'RESEARCHING' },
  DEVELOPING: { color: '#10b981', secondary: '#2dd4bf', intensity: 1.1, label: 'DEVELOPING' },
  LEARNING: { color: '#2dd4bf', secondary: '#38bdf8', intensity: 0.95, label: 'LEARNING' },
  SPEAKING: { color: '#34d399', secondary: '#22d3ee', intensity: 1.2, label: 'SPEAKING' },
  MULTI_AGENT: { color: '#22d3ee', secondary: '#10b981', intensity: 1.35, label: 'MULTI_TASK' },
  MONITORING: { color: '#10b981', secondary: '#64748b', intensity: 0.6, label: 'MONITORING' },
  ATTENTION: { color: '#f59e0b', secondary: '#22d3ee', intensity: 0.95, label: 'ATTENTION' },
  ERROR: { color: '#f43f5e', secondary: '#f59e0b', intensity: 1.15, label: 'ERROR' },
};

/** Connects to vince-core SSE stream `/api/events` with auto-reconnect and duplicate guard. */
export function useAuraEvents(enabled: boolean) {
  const [events, setEvents] = useState<AuraEvent[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') {
      setSseConnected(false);
      return;
    }

    let es: EventSource | null = null;
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      try {
        es = new EventSource(`${API_BASE}/api/events`);
        es.onopen = () => {
          if (!closed) setSseConnected(true);
        };
        es.addEventListener('aura', (ev: MessageEvent<string>) => {
          try {
            const parsed = JSON.parse(ev.data) as AuraEvent;
            if (!parsed?.id || seenIdsRef.current.has(parsed.id)) return;
            seenIdsRef.current.add(parsed.id);
            if (seenIdsRef.current.size > 200) {
              const first = seenIdsRef.current.values().next().value;
              if (first) seenIdsRef.current.delete(first);
            }
            setEvents((prev) => [parsed, ...prev].slice(0, 40));
          } catch {
            // ignore malformed frame
          }
        });
        es.onerror = () => {
          if (closed) return;
          setSseConnected(false);
          es?.close();
          reconnectTimer = window.setTimeout(connect, 3000);
        };
      } catch {
        setSseConnected(false);
      }
    };

    connect();
    return () => {
      closed = true;
      setSseConnected(false);
      if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [enabled]);

  return { events, sseConnected };
}

/** Derives one honest operational Aura state strictly from real VINCE state & events. */
export function useDerivedAuraState(params: {
  connected: boolean;
  health: SystemHealth | null;
  tasks: TaskRecord[];
  approvals: ApprovalItem[];
  micActive: boolean;
  speaking: boolean;
  inferenceActive: boolean;
  sseEvents: AuraEvent[];
}): DerivedAuraState {
  const { connected, health, tasks, approvals, micActive, speaking, inferenceActive, sseEvents } =
    params;

  return useMemo(() => {
    const mk = (
      state: AuraStateName,
      reason: string,
      activeCapability: string | null = null,
    ): DerivedAuraState => {
      const m = AURA_STATE_META[state];
      return {
        state,
        reason,
        activeCapability,
        color: m.color,
        secondaryColor: m.secondary,
        intensity: m.intensity,
      };
    };

    if (!connected || !health) {
      return mk('ERROR', 'vince-core offline at 127.0.0.1:8787', 'system');
    }
    if (!health.database_ok) {
      return mk('ERROR', 'SQLite persistence unavailable', 'memory');
    }

    if (micActive) {
      return mk('LISTENING', 'Microphone push-to-talk active', 'voice');
    }
    if (speaking) {
      return mk('SPEAKING', 'System text-to-speech playback active', 'voice');
    }

    const pending = approvals.filter((a) => a.status === 'PENDING');
    if (pending.length > 0) {
      return mk(
        'ATTENTION',
        `${pending.length} approval${pending.length === 1 ? '' : 's'} pending human decision`,
        pending[0].scope.includes('terminal') ? 'developer' : 'automation',
      );
    }

    const activeTasks = tasks.filter((t) =>
      ['RUNNING', 'VERIFYING', 'PLANNING', 'CREATED'].includes(t.state),
    );
    if (activeTasks.length >= 2) {
      return mk('MULTI_AGENT', `${activeTasks.length} concurrent tasks executing`, 'orchestrator');
    }
    if (activeTasks.length === 1) {
      const t = activeTasks[0];
      if (t.intent.includes('research')) {
        return mk('RESEARCHING', t.prompt.slice(0, 64), 'research');
      }
      if (t.intent.includes('developer') || t.intent.includes('terminal')) {
        return mk('DEVELOPING', t.prompt.slice(0, 64), 'developer');
      }
      if (t.intent.includes('learning')) {
        return mk('LEARNING', t.prompt.slice(0, 64), 'learning');
      }
      return mk('THINKING', t.prompt.slice(0, 64), 'model_router');
    }

    if (inferenceActive) {
      return mk('THINKING', 'Local Ollama inference running', 'model_router');
    }

    const recent = sseEvents[0];
    if (recent && Date.now() - new Date(recent.timestamp).getTime() < 5000) {
      if (recent.event_type === 'INFERENCE_STARTED') {
        return mk(
          recent.capability === 'research' ? 'RESEARCHING' : 'THINKING',
          recent.summary,
          recent.capability,
        );
      }
      if (recent.event_type === 'INFERENCE_FAILED') {
        return mk('ERROR', recent.summary, recent.capability);
      }
      if (recent.event_type === 'MEMORY_RETRIEVAL_STARTED') {
        return mk('LEARNING', recent.summary, 'memory');
      }
    }

    if (!health.ollama_online) {
      return mk('ATTENTION', 'Ollama daemon disconnected — local models unavailable', 'model_router');
    }

    const latestTask = tasks[0];
    if (latestTask && latestTask.state === 'FAILED' && Date.now() - new Date(latestTask.updated_at).getTime() < 15000) {
      return mk('ERROR', latestTask.error ?? 'Recent task failed', 'orchestrator');
    }

    if (health.cpu_usage_pct != null && health.cpu_usage_pct > 85) {
      return mk('MONITORING', `High host CPU (${health.cpu_usage_pct.toFixed(0)}%)`, 'system');
    }

    return mk('IDLE', `Ready · ${health.models.length} local model(s) online`, null);
  }, [connected, health, tasks, approvals, micActive, speaking, inferenceActive, sseEvents]);
}
