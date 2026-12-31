import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileText,
  FlaskConical,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Workflow,
} from 'lucide-react';
import { vinceApi } from '../services/api';
import type {
  AutomationArtifact,
  AutomationOverview,
  WorkflowDefinition,
  WorkflowExecution,
} from '../types/vince';

type AutoTab = 'dashboard' | 'library' | 'create' | 'executions' | 'artifacts' | 'recovery' | 'analytics';

interface AutomationStudioProps {
  connected: boolean;
  selectedModel: string;
  onRefreshParent: () => Promise<void>;
}

export function AutomationStudio({ connected, selectedModel, onRefreshParent }: AutomationStudioProps) {
  const [tab, setTab] = useState<AutoTab>('dashboard');
  const [overview, setOverview] = useState<AutomationOverview | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowDefinition[]>([]);
  const [executions, setExecutions] = useState<WorkflowExecution[]>([]);
  const [artifacts, setArtifacts] = useState<AutomationArtifact[]>([]);
  const [intentText, setIntentText] = useState('');
  const [idemKey, setIdemKey] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [selectedArt, setSelectedArt] = useState<{ artifact: AutomationArtifact; content: string | null } | null>(null);
  const [n8nUrl, setN8nUrl] = useState('');
  const [n8nPingMsg, setN8nPingMsg] = useState<string | null>(null);

  // Create/Import workflow state
  const [newId, setNewId] = useState('wf.custom.hello');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCat, setNewCat] = useState('01. Personal Intelligence');
  const [newPath, setNewPath] = useState<'fast' | 'n8n'>('n8n');
  const [newHandler, setNewHandler] = useState('n8n.webhook');
  const [newApproval, setNewApproval] = useState(true);

  const loadAll = useCallback(async () => {
    if (!connected) return;
    const [ov, wfs, exs, arts] = await Promise.allSettled([
      vinceApi.getAutomationOverview(),
      vinceApi.listWorkflows(),
      vinceApi.listExecutions(),
      vinceApi.listArtifacts(),
    ]);
    if (ov.status === 'fulfilled') {
      setOverview(ov.value);
      setN8nUrl((prev) => prev || ov.value.n8n.webhook_url);
    }
    if (wfs.status === 'fulfilled') setWorkflows(wfs.value);
    if (exs.status === 'fulfilled') setExecutions(exs.value);
    if (arts.status === 'fulfilled') setArtifacts(arts.value);
  }, [connected]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function runIntent(e: React.FormEvent) {
    e.preventDefault();
    if (!intentText.trim()) return;
    setBusyId('intent');
    setBanner(null);
    try {
      const res = await vinceApi.executeWorkflow({
        intent_prompt: intentText.trim(),
        input: { topic: intentText.trim(), prompt: intentText.trim() },
        idempotency_key: idemKey.trim() || undefined,
        model: selectedModel || null,
      });
      setBanner(
        res.duplicate_prevented
          ? `Duplicate prevented (idempotency hit) — reused execution ${res.execution.id.slice(0, 8)} [${res.execution.status}]`
          : `Execution ${res.execution.id.slice(0, 8)}: ${res.execution.status} (stage: ${res.execution.stage}${res.execution.persistence_ok ? ', artifact saved' : ''})`,
      );
      setIntentText('');
      await loadAll();
      await onRefreshParent();
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function runWorkflow(wf: WorkflowDefinition) {
    setBusyId(wf.id);
    setBanner(null);
    try {
      const res = await vinceApi.executeWorkflow({
        workflow_id: wf.id,
        input: { topic: wf.name },
        model: selectedModel || null,
      });
      setBanner(
        `${wf.name}: ${res.execution.status} (${res.execution.duration_ms}ms${res.execution.persistence_ok ? ', artifact verified & saved' : ''})`,
      );
      await loadAll();
      await onRefreshParent();
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Run failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function saveNewWorkflow(e: React.FormEvent) {
    e.preventDefault();
    if (!newId.trim() || !newName.trim()) return;
    setBusyId('create');
    try {
      await vinceApi.saveWorkflow({
        id: newId.trim(),
        name: newName.trim(),
        description: newDesc.trim() || 'Custom workflow',
        category: newCat,
        execution_path: newPath,
        requires_approval: newApproval,
        endpoint_or_handler: newHandler.trim() || 'n8n.webhook',
      });
      setBanner(`Registered '${newId.trim()}' (disabled by default until tested).`);
      setNewName('');
      setNewDesc('');
      setTab('library');
      await loadAll();
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Failed to save workflow.');
    } finally {
      setBusyId(null);
    }
  }

  function downloadTemplate(wf: WorkflowDefinition) {
    const content = wf.n8n_template_json || JSON.stringify(wf, null, 2);
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wf.id}.n8n.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const failedExecs = executions.filter((e) => ['FAILED', 'TIMED_OUT', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(e.status));
  const an = overview?.analytics;

  return (
    <section className="section-block" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="vt-ws-bar">
        <div className="vt-ws-tabs" role="tablist">
          {(
            [
              ['dashboard', 'Gateway', Workflow],
              ['library', `Library (${workflows.filter((w) => !w.archived).length})`, Layers],
              ['create', 'Create / Import', Plus],
              ['executions', `Executions (${executions.length})`, Activity],
              ['artifacts', `Artifacts (${artifacts.length})`, FileText],
              ['recovery', `Recovery (${failedExecs.length})`, AlertTriangle],
              ['analytics', 'Analytics', ShieldCheck],
            ] as Array<[AutoTab, string, typeof Workflow]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`vt-ws-tab${tab === id ? ' active' : ''}`}
              onClick={() => setTab(id)}
            >
              <Icon size={12} /> {label}
            </button>
          ))}
        </div>
        <button type="button" className="btn" onClick={() => void loadAll()}>
          <RefreshCw size={12} /> Refresh
        </button>
      </div>

      {banner && (
        <div className="empty-state" style={{ color: 'var(--text-primary)', borderColor: 'rgba(34,211,238,0.45)' }}>
          {banner}
        </div>
      )}

      {tab === 'dashboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <form onSubmit={runIntent} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              className="form-input"
              style={{ flex: 1, minWidth: 220 }}
              value={intentText}
              onChange={(e) => setIntentText(e.target.value)}
              placeholder='Natural intent (e.g., "Give me a daily briefing", "Analyze my repository", "Study plan for Rust")'
              disabled={!connected || busyId === 'intent'}
            />
            <input
              className="form-input"
              style={{ width: 155 }}
              value={idemKey}
              onChange={(e) => setIdemKey(e.target.value)}
              placeholder="Idempotency key (opt)"
            />
            <button type="submit" className="btn btn-primary" disabled={!connected || busyId === 'intent' || !intentText.trim()}>
              <Sparkles size={13} /> {busyId === 'intent' ? 'Orchestrating...' : 'Run Intent'}
            </button>
          </form>

          <div className="core-readout">
            <div className="core-cell">
              <div className="cell-label">Registered / Active</div>
              <div className="cell-value">{an ? `${an.active_workflows} / ${an.total_workflows}` : '--'}</div>
            </div>
            <div className="core-cell">
              <div className="cell-label">Completed / Saved Artifacts</div>
              <div className="cell-value">{an ? `${an.completed_executions} / ${an.total_artifacts}` : '--'}</div>
            </div>
            <div className="core-cell">
              <div className="cell-label">n8n Circuit Breaker</div>
              <div className="cell-value">{overview?.circuit_breaker.state ?? 'CLOSED'}</div>
            </div>
          </div>

          <div className="vt-ai-card">
            <div className="cell-label" style={{ marginBottom: 6 }}>n8n Orchestration Gateway (loopback / HTTPS only)</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="form-input"
                style={{ flex: 1, minWidth: 220 }}
                value={n8nUrl}
                onChange={(e) => setN8nUrl(e.target.value)}
                placeholder="http://127.0.0.1:5678/webhook/vince-gateway"
              />
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  try {
                    const saved = await vinceApi.saveN8nConfig(n8nUrl.trim());
                    setN8nPingMsg(`Saved: ${saved.last_status}`);
                    await loadAll();
                  } catch (err) {
                    setN8nPingMsg(err instanceof Error ? err.message : 'Save failed');
                  }
                }}
              >
                Save URL
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const res = await vinceApi.pingN8n();
                  setN8nPingMsg(
                    `n8n reachable=${res.reachable} · Circuit Breaker: ${res.circuit_breaker.state} (failures: ${res.circuit_breaker.consecutive_failures})`,
                  );
                  await loadAll();
                }}
              >
                Ping n8n
              </button>
            </div>
            <div className="section-meta" style={{ marginTop: 6 }}>
              Artifacts dir: <code>{overview?.artifacts_dir ?? '%LOCALAPPDATA%\\VINCE\\artifacts'}</code> · Auth secret env: <code>VINCE_N8N_SECRET</code> ({overview?.n8n.secret_env_configured ? 'SET' : 'NOT SET'})
            </div>
            {n8nPingMsg && <div className="section-meta" style={{ marginTop: 4, color: 'var(--accent-cyan)' }}>{n8nPingMsg}</div>}
          </div>
        </div>
      )}

      {tab === 'library' && (
        <div className="data-list" style={{ maxHeight: 420, overflowY: 'auto' }}>
          {workflows.filter((w) => !w.archived).map((wf) => (
            <div key={wf.id} className="data-row">
              <div className="data-row-main">
                <div className="data-row-title">
                  {wf.name} <span className="section-meta">v{wf.version} · {wf.id}</span>
                </div>
                <div className="data-row-sub">
                  {wf.category} · {wf.execution_path.toUpperCase()} · {wf.description}
                </div>
              </div>
              <span className={`badge ${wf.tested ? 'ok' : 'warn'}`}>{wf.tested ? 'TESTED' : 'UNTESTED'}</span>
              {wf.requires_approval && <span className="badge warn">APPROVAL</span>}
              <button
                type="button"
                className="btn btn-icon"
                title="Dry-run test workflow"
                onClick={async () => {
                  setBusyId(wf.id);
                  const res = await vinceApi.testWorkflow(wf.id);
                  setBanner(`Test ${wf.id}: ${res.status} (${res.duration_ms}ms)`);
                  setBusyId(null);
                  await loadAll();
                }}
              >
                <FlaskConical size={13} />
              </button>
              <button
                type="button"
                className="btn btn-icon"
                title="Export n8n JSON template"
                onClick={() => downloadTemplate(wf)}
              >
                <Download size={13} />
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await vinceApi.toggleWorkflow(wf.id, !wf.enabled);
                  await loadAll();
                }}
              >
                {wf.enabled ? 'Disable' : 'Enable'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!wf.enabled || busyId === wf.id}
                onClick={() => void runWorkflow(wf)}
              >
                <Play size={11} /> Run
              </button>
              <button
                type="button"
                className="btn btn-icon"
                title="Archive workflow"
                onClick={async () => {
                  await vinceApi.archiveWorkflow(wf.id);
                  await loadAll();
                }}
              >
                <Archive size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'create' && (
        <form onSubmit={saveNewWorkflow} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="two-col">
            <input className="form-input" value={newId} onChange={(e) => setNewId(e.target.value)} placeholder="wf.custom.name" />
            <input className="form-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Human-readable workflow name" />
          </div>
          <input className="form-input" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Description of what this workflow accomplishes" />
          <div className="two-col">
            <select className="form-input" value={newCat} onChange={(e) => setNewCat(e.target.value)}>
              {[
                '01. Personal Intelligence', '02. Research Intelligence', '03. Developer Intelligence',
                '04. Learning Intelligence', '05. Document & File Intelligence', '06. Communication Intelligence',
                '07. System Intelligence', '08. Multi-Agent Orchestration', '09. Productivity Intelligence',
                '10. Data Intelligence', '11. Integration Intelligence', '12. Automation Self-Management',
              ].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select className="form-input" value={newPath} onChange={(e) => setNewPath(e.target.value as 'fast' | 'n8n')}>
              <option value="n8n">Durable n8n Path</option>
              <option value="fast">Fast Local Path</option>
            </select>
          </div>
          <div className="two-col">
            <input className="form-input" value={newHandler} onChange={(e) => setNewHandler(e.target.value)} placeholder="Handler or webhook slug" />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <input type="checkbox" checked={newApproval} onChange={(e) => setNewApproval(e.target.checked)} />
              Require human approval before executing
            </label>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busyId === 'create' || !newName.trim()}>
            <Plus size={13} /> Register Workflow (disabled until tested)
          </button>
        </form>
      )}

      {tab === 'executions' && (
        <div className="data-list" style={{ maxHeight: 400, overflowY: 'auto' }}>
          {executions.length === 0 ? (
            <div className="empty-state">No workflow executions recorded yet. Run an intent or workflow above.</div>
          ) : (
            executions.map((ex) => (
              <div key={ex.id} className="data-row">
                <div className="data-row-main">
                  <div className="data-row-title">
                    {ex.workflow_id} <span className="section-meta">v{ex.workflow_version} · {ex.duration_ms}ms</span>
                  </div>
                  <div className="data-row-sub">
                    Stage: {ex.stage} · Path: {ex.path_used} · Persisted: {ex.persistence_ok ? 'YES' : 'NO'} · Retries: {ex.retry_count}
                    {ex.error_message ? ` · ERR: ${ex.error_message}` : ''}
                  </div>
                </div>
                <span className={`badge ${ex.status === 'COMPLETED' ? 'ok' : ex.status === 'REQUIRES_APPROVAL' ? 'warn' : 'err'}`}>
                  {ex.status === 'COMPLETED' && <CheckCircle2 size={10} />} {ex.status}
                </span>
                {(ex.status === 'RUNNING' || ex.status === 'REQUIRES_APPROVAL') && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={async () => {
                      await vinceApi.cancelExecution(ex.id);
                      await loadAll();
                    }}
                  >
                    <Square size={10} /> Cancel
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'artifacts' && (
        <div className="two-col">
          <div className="data-list" style={{ maxHeight: 380, overflowY: 'auto' }}>
            {artifacts.length === 0 ? (
              <div className="empty-state">No persisted artifacts yet.</div>
            ) : (
              artifacts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="data-row"
                  style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                  onClick={async () => {
                    const detail = await vinceApi.getArtifact(a.id);
                    setSelectedArt(detail);
                  }}
                >
                  <div className="data-row-main">
                    <div className="data-row-title">{a.title}</div>
                    <div className="data-row-sub">
                      {a.size_bytes} B · sha256 {a.sha256.slice(0, 12)}... · {a.workflow_id}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
          <div className="vt-ai-card" style={{ maxHeight: 380, overflowY: 'auto' }}>
            {!selectedArt ? (
              <div className="section-meta">Select an artifact on the left to inspect its verified persisted file.</div>
            ) : (
              <>
                <div className="cell-label">{selectedArt.artifact.file_path}</div>
                <pre className="term-stdout" style={{ marginTop: 8 }}>{selectedArt.content ?? '(file unreadable or missing)'}</pre>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'recovery' && (
        <div className="data-list">
          {failedExecs.length === 0 ? (
            <div className="empty-state">Recovery queue clear — zero failed, timed-out, or partial executions.</div>
          ) : (
            failedExecs.map((ex) => (
              <div key={ex.id} className="data-row">
                <div className="data-row-main">
                  <div className="data-row-title">{ex.workflow_id} [{ex.error_class ?? ex.status}]</div>
                  <div className="data-row-sub">{ex.error_message ?? ex.persistence_error ?? 'Cancelled or incomplete'}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    try {
                      await vinceApi.retryExecution(ex.id);
                      setBanner(`Retried ${ex.workflow_id}`);
                    } catch (err) {
                      setBanner(err instanceof Error ? err.message : 'Retry blocked (non-idempotent).');
                    }
                    await loadAll();
                  }}
                >
                  <RotateCcw size={11} /> Retry
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'analytics' && (
        <div className="core-readout">
          <div className="core-cell">
            <div className="cell-label">Total Executions</div>
            <div className="cell-value">{an?.total_executions ?? 0}</div>
          </div>
          <div className="core-cell">
            <div className="cell-label">Avg / p95 Latency</div>
            <div className="cell-value">{an ? `${an.avg_duration_ms.toFixed(0)}ms / ${an.p95_duration_ms}ms` : '--'}</div>
          </div>
          <div className="core-cell">
            <div className="cell-label">Failed / Cancelled</div>
            <div className="cell-value">{an ? `${an.failed_executions} / ${an.cancelled_executions}` : '--'}</div>
          </div>
        </div>
      )}
    </section>
  );
}
