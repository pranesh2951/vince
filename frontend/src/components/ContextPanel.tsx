import type { ApprovalItem, CapabilityInfo, MemoryItem, TaskRecord } from '../types/vince';

interface ContextPanelProps {
  tasks: TaskRecord[];
  approvals: ApprovalItem[];
  capabilities: CapabilityInfo[];
  memories: MemoryItem[];
  onDecideApproval: (id: string, approved: boolean) => void;
  onCancelTask: (id: string) => void;
}

const CAP_BADGE: Record<string, string> = {
  ONLINE: 'ok',
  DEGRADED: 'warn',
  OFFLINE: '',
  NOT_IMPLEMENTED: '',
};

export function ContextPanel({
  tasks,
  approvals,
  capabilities,
  memories,
  onDecideApproval,
  onCancelTask,
}: ContextPanelProps) {
  const pending = approvals.filter((a) => a.status === 'PENDING');
  const active = tasks.filter((t) =>
    ['CREATED', 'PLANNING', 'WAITING_FOR_APPROVAL', 'RUNNING', 'VERIFYING'].includes(t.state),
  );
  const errors = tasks.filter((t) => t.state === 'FAILED' && t.error);

  return (
    <aside className="context-panel" aria-label="Contextual controls">
      <div>
        <h3 className="ctx-group-title">
          <span>Approvals required</span>
          <span className={`badge ${pending.length > 0 ? 'warn' : ''}`}>{pending.length}</span>
        </h3>
        {pending.length === 0 ? (
          <div className="empty-state" style={{ padding: 10 }}>
            No pending permission requests.
          </div>
        ) : (
          <div className="data-list">
            {pending.map((ap) => (
              <div key={ap.id} className="data-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div>
                  <div className="data-row-title">{ap.action}</div>
                  <div className="data-row-sub">Scope: {ap.scope} ({ap.risk} risk)</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>{ap.reason}</div>
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <button type="button" className="btn btn-primary" onClick={() => onDecideApproval(ap.id, true)}>
                    Approve
                  </button>
                  <button type="button" className="btn btn-danger" onClick={() => onDecideApproval(ap.id, false)}>
                    Deny
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="ctx-group-title">
          <span>Active tasks</span>
          <span className="badge cyan">{active.length}</span>
        </h3>
        {active.length === 0 ? (
          <div className="empty-state" style={{ padding: 10 }}>Idle — no active tasks.</div>
        ) : (
          <div className="data-list">
            {active.map((t) => (
              <div key={t.id} className="data-row">
                <div className="data-row-main">
                  <div className="data-row-title">{t.prompt}</div>
                  <div className="data-row-sub">{t.state}</div>
                </div>
                <button type="button" className="btn btn-danger" onClick={() => onCancelTask(t.id)}>
                  Cancel
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="ctx-group-title">
          <span>Capabilities</span>
          <span className="section-meta">{capabilities.length}</span>
        </h3>
        {capabilities.length === 0 ? (
          <div className="empty-state" style={{ padding: 10 }}>Start Rust core to inspect live capabilities.</div>
        ) : (
          <div className="data-list">
            {capabilities.map((c) => (
              <div key={c.id} className="data-row" style={{ padding: '7px 10px' }}>
                <div className="data-row-main">
                  <div className="data-row-title" style={{ fontSize: 12 }}>{c.name}</div>
                  <div className="data-row-sub">{c.detail}</div>
                </div>
                <span className={`badge ${CAP_BADGE[c.status] ?? ''}`}>
                  {c.status.replace('_', ' ')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="ctx-group-title">
          <span>Memory refs</span>
          <span className="section-meta">{memories.length}</span>
        </h3>
        {memories.length === 0 ? (
          <div className="empty-state" style={{ padding: 10 }}>No stored memories loaded.</div>
        ) : (
          <div className="data-list">
            {memories.slice(0, 3).map((m) => (
              <div key={m.id} className="data-row" style={{ padding: '7px 10px' }}>
                <div className="data-row-main">
                  <div className="data-row-title" style={{ fontSize: 12 }}>{m.title}</div>
                  <div className="data-row-sub">{m.kind} · v{m.version}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {errors.length > 0 && (
        <div>
          <h3 className="ctx-group-title">
            <span>Recent errors</span>
            <span className="badge err">{errors.length}</span>
          </h3>
          <div className="data-list">
            {errors.slice(0, 3).map((t) => (
              <div key={t.id} className="data-row" style={{ borderColor: 'rgba(244,63,94,0.35)' }}>
                <div className="data-row-main">
                  <div className="data-row-title" style={{ fontSize: 12 }}>{t.prompt}</div>
                  <div className="data-row-sub" style={{ color: 'var(--accent-rose)' }}>{t.error}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
