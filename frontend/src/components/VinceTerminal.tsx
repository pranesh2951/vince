import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Columns2,
  Copy,
  CornerDownLeft,
  Eraser,
  FolderGit2,
  History,
  Maximize2,
  Minimize2,
  PanelRight,
  Play,
  Plus,
  Rows2,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Workflow,
  X,
  XCircle,
} from 'lucide-react';
import { vinceApi } from '../services/api';
import type {
  AiCommandSuggestion,
  AuthorizedFolder,
  PipelineInfo,
  ProjectInfo,
  ShellInfo,
  SystemHealth,
  TerminalEntry,
  TerminalProcessInfo,
  VclAlias,
  VclResponse,
} from '../types/vince';

type WorkspaceTab =
  | 'terminal'
  | 'processes'
  | 'intelligence'
  | 'projects'
  | 'history'
  | 'workflows'
  | 'monitoring';

type SessionMode = 'shell' | 'vcl' | 'admin';
type TermTheme = 'graphite' | 'obsidian' | 'emerald';

interface TermSession {
  id: string;
  name: string;
  mode: SessionMode;
  shell: string;
  cwd: string;
  vclLogs: VclResponse[];
  clearedBefore: string | null;
}

interface VinceTerminalProps {
  connected: boolean;
  health: SystemHealth | null;
  selectedModel: string;
  authorizedFolders: AuthorizedFolder[];
  entries: TerminalEntry[];
  onRunShell: (payload: {
    command: string;
    cwd?: string | null;
    elevated: boolean;
    shell?: string | null;
    session_id?: string | null;
  }) => Promise<TerminalEntry>;
  onOpenApprovals?: () => void;
  onRefreshAll?: () => Promise<void>;
}

const MAX_TABS = 12;
const STORAGE_KEY = 'vince_terminal_sessions_v1';

const VCL_COMPLETIONS = [
  'v help',
  'v status',
  'v model list',
  'v task list',
  'v system health',
  'v shell list',
  'v proc list',
  'v memory find ',
  'v dev inspect ',
  'v research ""',
  'v ask ',
  'v history',
  'v pipeline list',
  'v pipeline run project-check',
  'v pipeline run system-audit',
  'v pipeline run workspace-health',
  'v alias list',
  'v alias set ',
];

const SHELL_CHIPS = ['Get-Date', 'pwd', 'ls', 'git status', 'whoami'];

function loadSavedSessions(defaultCwd: string): TermSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) throw new Error('empty');
    const parsed = JSON.parse(raw) as Array<Partial<TermSession>>;
    if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('empty');
    return parsed.slice(0, MAX_TABS).map((s, i) => ({
      id: s.id || `sess-${i + 1}`,
      name: s.name || `Session ${i + 1}`,
      mode: s.mode === 'vcl' || s.mode === 'admin' ? s.mode : 'shell',
      shell: s.shell || 'pwsh',
      cwd: s.cwd || defaultCwd,
      vclLogs: [],
      clearedBefore: null,
    }));
  } catch {
    return [
      {
        id: 'sess-main',
        name: 'Primary',
        mode: 'shell',
        shell: 'pwsh',
        cwd: defaultCwd,
        vclLogs: [],
        clearedBefore: null,
      },
    ];
  }
}

export function VinceTerminal({
  connected,
  health,
  selectedModel,
  authorizedFolders,
  entries,
  onRunShell,
  onOpenApprovals,
  onRefreshAll,
}: VinceTerminalProps) {
  const defaultCwd = authorizedFolders[0]?.path ?? '';
  const [wsTab, setWsTab] = useState<WorkspaceTab>('terminal');
  const [sessions, setSessions] = useState<TermSession[]>(() => loadSavedSessions(defaultCwd));
  const [activeId, setActiveId] = useState<string>(() => sessions[0]?.id ?? 'sess-main');
  const [splitMode, setSplitMode] = useState<'none' | 'vertical' | 'horizontal'>('none');
  const [splitId, setSplitId] = useState<string | null>(null);
  const [splitRatio, setSplitRatio] = useState(50);
  const [fullScreen, setFullScreen] = useState(false);
  const [sideOpen, setSideOpen] = useState(true);
  const [theme, setTheme] = useState<TermTheme>('graphite');
  const [fontSize, setFontSize] = useState(12);
  const [opacity, setOpacity] = useState(100);

  // Per-session drafts & state
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const [errMap, setErrMap] = useState<Record<string, string | null>>({});
  const [histIdxMap, setHistIdxMap] = useState<Record<string, number>>({});

  // Backend discovered metadata
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [processes, setProcesses] = useState<TerminalProcessInfo[]>([]);
  const [pipelines, setPipelines] = useState<PipelineInfo[]>([]);
  const [aliases, setAliases] = useState<VclAlias[]>([]);
  const [aliasName, setAliasName] = useState('');
  const [aliasExp, setAliasExp] = useState('');
  const [pipelineOut, setPipelineOut] = useState<VclResponse | null>(null);

  // AI Intelligence assistant state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<AiCommandSuggestion | null>(null);
  const [aiErr, setAiErr] = useState<string | null>(null);

  // Projects detection state
  const [projectInfo, setProjectInfo] = useState<ProjectInfo | null>(null);
  const [projectBusy, setProjectBusy] = useState(false);
  const [projectErr, setProjectErr] = useState<string | null>(null);

  // History filter
  const [histQuery, setHistQuery] = useState('');
  const [histFilter, setHistFilter] = useState<'all' | 'normal' | 'admin' | 'failed'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);

  const outputRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Persist sessions metadata (never secrets/output buffers)
  useEffect(() => {
    const slim = sessions.map(({ id, name, mode, shell, cwd }) => ({ id, name, mode, shell, cwd }));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
    } catch {
      // ignore storage quota errors
    }
  }, [sessions]);

  // Fill empty CWD when authorized folders load
  useEffect(() => {
    if (!authorizedFolders.length) return;
    setSessions((prev) =>
      prev.map((s) => (s.cwd ? s : { ...s, cwd: authorizedFolders[0].path })),
    );
  }, [authorizedFolders]);

  const loadMeta = useCallback(async () => {
    if (!connected) return;
    const [sh, pr, pl, al] = await Promise.allSettled([
      vinceApi.listShells(),
      vinceApi.listTerminalProcesses(),
      vinceApi.listVclPipelines(),
      vinceApi.listVclAliases(),
    ]);
    if (sh.status === 'fulfilled') setShells(sh.value);
    if (pr.status === 'fulfilled') setProcesses(pr.value);
    if (pl.status === 'fulfilled') setPipelines(pl.value);
    if (al.status === 'fulfilled') setAliases(al.value);
  }, [connected]);

  useEffect(() => {
    void loadMeta();
    if (!connected) return;
    const t = window.setInterval(() => {
      vinceApi.listTerminalProcesses().then(setProcesses).catch(() => {});
    }, 2500);
    return () => window.clearInterval(t);
  }, [connected, loadMeta]);

  const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0];
  const waitingCount = useMemo(
    () => entries.filter((e) => e.status === 'WAITING_FOR_APPROVAL').length,
    [entries],
  );

  function addTab(mode: SessionMode = 'shell') {
    if (sessions.length >= MAX_TABS) return;
    const id = `sess-${Date.now()}`;
    const newSess: TermSession = {
      id,
      name: mode === 'vcl' ? `VCL ${sessions.length + 1}` : `Shell ${sessions.length + 1}`,
      mode,
      shell: shells[0]?.id ?? 'pwsh',
      cwd: activeSession?.cwd || defaultCwd,
      vclLogs: [],
      clearedBefore: null,
    };
    setSessions((prev) => [...prev, newSess]);
    setActiveId(id);
    if (splitMode !== 'none' && !splitId) setSplitId(id);
  }

  function closeTab(id: string) {
    if (sessions.length <= 1) return;
    const next = sessions.filter((s) => s.id !== id);
    setSessions(next);
    if (activeId === id) setActiveId(next[0].id);
    if (splitId === id) {
      setSplitId(null);
      setSplitMode('none');
    }
  }

  function updateSession(id: string, patch: Partial<TermSession>) {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  function toggleSplit(dir: 'vertical' | 'horizontal') {
    if (splitMode === dir) {
      setSplitMode('none');
      return;
    }
    let secondary = splitId && splitId !== activeId ? splitId : sessions.find((s) => s.id !== activeId)?.id;
    if (!secondary) {
      const id = `sess-${Date.now()}`;
      setSessions((prev) => [
        ...prev,
        {
          id,
          name: 'VCL Split',
          mode: 'vcl',
          shell: shells[0]?.id ?? 'pwsh',
          cwd: activeSession?.cwd || defaultCwd,
          vclLogs: [],
          clearedBefore: null,
        },
      ]);
      secondary = id;
    }
    setSplitId(secondary);
    setSplitMode(dir);
  }

  async function executeInSession(sess: TermSession, rawText: string) {
    const cmd = rawText.trim();
    if (!cmd || !connected || busyMap[sess.id]) return;
    setBusyMap((m) => ({ ...m, [sess.id]: true }));
    setErrMap((m) => ({ ...m, [sess.id]: null }));
    setHistIdxMap((m) => ({ ...m, [sess.id]: -1 }));
    try {
      if (sess.mode === 'vcl' || cmd.toLowerCase().startsWith('v ')) {
        const res = await vinceApi.executeVcl({
          input: cmd,
          cwd: sess.cwd || null,
          model: selectedModel || null,
        });
        updateSession(sess.id, { vclLogs: [...sess.vclLogs.slice(-29), res] });
        setDrafts((d) => ({ ...d, [sess.id]: '' }));
        if (cmd.includes('alias')) {
          vinceApi.listVclAliases().then(setAliases).catch(() => {});
        }
      } else {
        await onRunShell({
          command: cmd,
          cwd: sess.cwd || null,
          elevated: sess.mode === 'admin',
          shell: sess.shell,
          session_id: sess.id,
        });
        setDrafts((d) => ({ ...d, [sess.id]: '' }));
      }
      if (onRefreshAll) await onRefreshAll();
    } catch (err) {
      setErrMap((m) => ({
        ...m,
        [sess.id]: err instanceof Error ? err.message : 'Execution failed',
      }));
    } finally {
      setBusyMap((m) => ({ ...m, [sess.id]: false }));
      window.setTimeout(() => {
        const el = outputRefs.current[sess.id];
        if (el) el.scrollTop = el.scrollHeight;
      }, 40);
    }
  }

  async function handleAskAi(customPrompt?: string, lastErr?: string) {
    const prompt = (customPrompt ?? aiPrompt).trim();
    if (!prompt || !connected) return;
    setAiBusy(true);
    setAiErr(null);
    setAiSuggestion(null);
    try {
      const sug = await vinceApi.suggestTerminalCommand({
        prompt,
        cwd: activeSession?.cwd || null,
        shell: activeSession?.shell || 'pwsh',
        last_error: lastErr ?? null,
        model: selectedModel || null,
      });
      setAiSuggestion(sug);
    } catch (err) {
      setAiErr(err instanceof Error ? err.message : 'AI suggestion failed.');
    } finally {
      setAiBusy(false);
    }
  }

  async function handleDetectProject(path: string) {
    if (!path.trim() || !connected) return;
    setProjectBusy(true);
    setProjectErr(null);
    try {
      const info = await vinceApi.detectProject(path.trim());
      setProjectInfo(info);
    } catch (err) {
      setProjectErr(err instanceof Error ? err.message : 'Detection blocked or failed.');
    } finally {
      setProjectBusy(false);
    }
  }

  async function handleCopy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // clipboard blocked
    }
  }

  const filteredHistory = useMemo(() => {
    const q = histQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (histFilter === 'normal' && e.mode !== 'normal') return false;
      if (histFilter === 'admin' && e.mode !== 'admin') return false;
      if (histFilter === 'failed' && e.status !== 'FAILED') return false;
      if (!q) return true;
      return (
        e.command.toLowerCase().includes(q) ||
        e.stdout.toLowerCase().includes(q) ||
        e.stderr.toLowerCase().includes(q) ||
        e.cwd.toLowerCase().includes(q)
      );
    });
  }, [entries, histQuery, histFilter]);

  function renderPane(sess: TermSession, isPrimary: boolean) {
    const sessEntries = [...entries]
      .filter((e) => !e.session_id || e.session_id === sess.id || (isPrimary && e.session_id === 'default'))
      .filter((e) => !sess.clearedBefore || e.created_at > sess.clearedBefore)
      .reverse();
    const draft = drafts[sess.id] ?? '';
    const busy = Boolean(busyMap[sess.id]);
    const err = errMap[sess.id];
    const lastFailed = [...sessEntries].reverse().find((e) => e.status === 'FAILED');

    const cmdHistory = Array.from(new Set(entries.map((e) => e.command)));
    const suggestions =
      sess.mode === 'vcl' || draft.startsWith('v ')
        ? VCL_COMPLETIONS.filter((c) => c.toLowerCase().includes(draft.toLowerCase())).slice(0, 5)
        : [];

    return (
      <div
        key={sess.id}
        className={`vt-pane vt-mode-${sess.mode}${activeId === sess.id ? ' focused' : ''}`}
        onClick={() => setActiveId(sess.id)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          const txt = e.dataTransfer.getData('text/plain');
          const insert = f ? `"${f.name}"` : txt;
          if (insert) {
            setDrafts((d) => ({ ...d, [sess.id]: `${d[sess.id] ?? ''} ${insert}`.trim() }));
          }
        }}
      >
        <div className="vt-pane-bar">
          <div className="terminal-mode-toggle" role="group" aria-label="Session mode">
            <button
              type="button"
              className={`term-mode-btn${sess.mode === 'shell' ? ' active-normal' : ''}`}
              onClick={() => updateSession(sess.id, { mode: 'shell' })}
            >
              <Shield size={11} /> Shell
            </button>
            <button
              type="button"
              className={`term-mode-btn${sess.mode === 'vcl' ? ' active-vcl' : ''}`}
              onClick={() => updateSession(sess.id, { mode: 'vcl' })}
            >
              <Sparkles size={11} /> VCL
            </button>
            <button
              type="button"
              className={`term-mode-btn${sess.mode === 'admin' ? ' active-admin' : ''}`}
              onClick={() => updateSession(sess.id, { mode: 'admin' })}
            >
              <ShieldAlert size={11} /> Admin
            </button>
          </div>

          {sess.mode !== 'vcl' && (
            <select
              className="vt-shell-select"
              value={sess.shell}
              onChange={(e) => updateSession(sess.id, { shell: e.target.value })}
              aria-label="Target OS shell"
            >
              {shells.length === 0 ? (
                <option value="pwsh">pwsh</option>
              ) : (
                shells.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.name}
                  </option>
                ))
              )}
            </select>
          )}

          <input
            list="vt-cwd-list"
            className="vt-cwd-input"
            value={sess.cwd}
            onChange={(e) => updateSession(sess.id, { cwd: e.target.value })}
            placeholder="Authorized working directory..."
            aria-label="Working directory"
          />

          <button
            type="button"
            className="btn btn-icon"
            title="Clear pane view (Ctrl+L; SQLite history preserved)"
            onClick={() =>
              updateSession(sess.id, { clearedBefore: new Date().toISOString(), vclLogs: [] })
            }
          >
            <Eraser size={13} />
          </button>
        </div>

        <div
          className={`vt-screen theme-${theme}`}
          ref={(el) => {
            outputRefs.current[sess.id] = el;
          }}
          style={{ fontSize, opacity: opacity / 100 }}
        >
          {!connected ? (
            <div className="terminal-empty">Core offline — execution disabled.</div>
          ) : sessEntries.length === 0 && sess.vclLogs.length === 0 ? (
            <div className="terminal-empty">
              {sess.mode === 'vcl'
                ? 'VCL interpreter ready. Try `v help`, `v status`, `v model list`, `v pipeline run project-check`, or `v ask <request>`.'
                : sess.mode === 'admin'
                  ? 'Admin (UAC) mode: every command pauses in WAITING_FOR_APPROVAL, then opens Windows UAC after approval.'
                  : `Native ${sess.shell} ready. Safe commands run silently; destructive commands pause for approval.`}
            </div>
          ) : (
            <>
              {sessEntries.map((entry) => (
                <div key={entry.id} className={`term-entry term-status-${entry.status.toLowerCase()}`}>
                  <div className="term-entry-cmd">
                    <span className={`term-prompt ${entry.mode}`}>
                      {entry.mode === 'admin' ? 'ADMIN>' : `${entry.shell ?? sess.shell}>`}
                    </span>
                    <span className="term-cmd-text">{entry.command}</span>
                    <span className="term-entry-meta">
                      {entry.status === 'COMPLETED' && <CheckCircle2 size={11} />}
                      {entry.status === 'WAITING_FOR_APPROVAL' && <AlertTriangle size={11} />}
                      {(entry.status === 'FAILED' || entry.status === 'CANCELLED') && <XCircle size={11} />}
                      <span>{entry.status}</span>
                      {entry.exit_code != null && <span>exit {entry.exit_code}</span>}
                      {entry.duration_ms > 0 && <span>{entry.duration_ms}ms</span>}
                      <button
                        type="button"
                        className="vt-mini-btn"
                        title="Copy output"
                        onClick={() => void handleCopy(entry.stdout || entry.stderr || entry.command, entry.id)}
                      >
                        <Copy size={10} />
                        {copiedId === entry.id ? 'Copied' : ''}
                      </button>
                    </span>
                  </div>
                  {entry.stdout && <pre className="term-stdout">{entry.stdout}</pre>}
                  {entry.stderr && <pre className="term-stderr">{entry.stderr}</pre>}
                  {entry.status === 'FAILED' && (
                    <button
                      type="button"
                      className="term-chip"
                      style={{ marginTop: 4 }}
                      onClick={() => {
                        setWsTab('intelligence');
                        setAiPrompt(`Diagnose and fix this ${entry.shell ?? sess.shell} error from: ${entry.command}`);
                        void handleAskAi(`Diagnose and fix this error from: ${entry.command}`, entry.stderr || entry.stdout);
                      }}
                    >
                      <Bot size={10} /> AI Diagnose
                    </button>
                  )}
                </div>
              ))}

              {sess.vclLogs.map((log, i) => (
                <div key={`${sess.id}-vcl-${i}`} className="term-entry vt-vcl-entry">
                  <div className="term-entry-cmd">
                    <span className="term-prompt vcl">VCL&gt;</span>
                    <span className="term-cmd-text">{log.command}</span>
                    <span className="term-entry-meta">
                      <span>{log.kind.toUpperCase()}</span>
                      <span>{log.duration_ms}ms</span>
                    </span>
                  </div>
                  <pre className={log.kind === 'error' ? 'term-stderr' : 'vt-vcl-out'}>{log.output}</pre>
                  {log.suggested_command && (
                    <div className="vt-sug-inline">
                      <code>{log.suggested_command}</code>
                      <button
                        type="button"
                        className="term-chip"
                        onClick={() => {
                          updateSession(sess.id, { mode: log.requires_approval ? 'admin' : 'shell' });
                          setDrafts((d) => ({ ...d, [sess.id]: log.suggested_command ?? '' }));
                        }}
                      >
                        Load into Shell (preview)
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>

        {err && <div className="terminal-error">{err}</div>}

        {suggestions.length > 0 && draft.trim().length > 0 && (
          <div className="vt-autocomplete">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="term-chip"
                onClick={() => setDrafts((d) => ({ ...d, [sess.id]: s }))}
              >
                {s}
              </button>
            ))}
          </div>
        )}

        <div className="vt-quick-row">
          {(sess.mode === 'vcl' ? ['v help', 'v status', 'v model list', 'v pipeline run project-check', 'v ask list large files'] : SHELL_CHIPS).map((c) => (
            <button
              key={c}
              type="button"
              className="term-chip"
              onClick={() => setDrafts((d) => ({ ...d, [sess.id]: c }))}
            >
              {c}
            </button>
          ))}
          {lastFailed && (
            <button
              type="button"
              className="term-chip"
              onClick={() => {
                setWsTab('intelligence');
                void handleAskAi(`Fix failed command: ${lastFailed.command}`, lastFailed.stderr || lastFailed.stdout);
              }}
            >
              <Sparkles size={10} /> Diagnose last error
            </button>
          )}
        </div>

        <form
          className="terminal-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            void executeInSession(sess, draft);
          }}
        >
          <span className={`term-prompt ${sess.mode}`}>
            {sess.mode === 'vcl' ? 'VCL>' : sess.mode === 'admin' ? 'ADMIN>' : `${sess.shell}>`}
          </span>
          <input
            className="terminal-input"
            value={draft}
            onChange={(e) => setDrafts((d) => ({ ...d, [sess.id]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key.toLowerCase() === 'l') {
                e.preventDefault();
                updateSession(sess.id, { clearedBefore: new Date().toISOString(), vclLogs: [] });
              } else if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                e.preventDefault();
                const next = Math.min((histIdxMap[sess.id] ?? -1) + 1, cmdHistory.length - 1);
                setHistIdxMap((m) => ({ ...m, [sess.id]: next }));
                setDrafts((d) => ({ ...d, [sess.id]: cmdHistory[next] }));
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = (histIdxMap[sess.id] ?? -1) - 1;
                setHistIdxMap((m) => ({ ...m, [sess.id]: Math.max(-1, next) }));
                setDrafts((d) => ({ ...d, [sess.id]: next >= 0 ? cmdHistory[next] : '' }));
              }
            }}
            placeholder={
              sess.mode === 'vcl'
                ? 'Type VCL command (e.g., v status, v dev inspect, v ask ...)'
                : sess.mode === 'admin'
                  ? 'Elevated command (requires Approval + Windows UAC)...'
                  : 'Enter command (drop file path, Up/Down history, Ctrl+L clear)...'
            }
            disabled={!connected || busy}
            spellCheck={false}
          />
          <button
            type="submit"
            className={`btn ${sess.mode === 'admin' ? 'term-btn-admin' : 'btn-primary'}`}
            disabled={!connected || busy || !draft.trim()}
          >
            <CornerDownLeft size={13} />
            {busy ? 'Running' : sess.mode === 'vcl' ? 'Exec VCL' : sess.mode === 'admin' ? 'Request' : 'Run'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <section
      className={`section-block vt-workstation${fullScreen ? ' vt-fullscreen' : ''}`}
      aria-label="VINCE Terminal Workstation"
    >
      <datalist id="vt-cwd-list">
        {authorizedFolders.map((f) => (
          <option key={f.path} value={f.path} />
        ))}
      </datalist>

      {/* Top operational workspace bar */}
      <div className="vt-ws-bar">
        <div className="vt-ws-tabs" role="tablist">
          {(
            [
              ['terminal', 'Terminal', Terminal],
              ['processes', `Processes (${processes.length})`, Activity],
              ['intelligence', 'Intelligence', Bot],
              ['projects', 'Projects', FolderGit2],
              ['history', `History (${entries.length})`, History],
              ['workflows', 'Workflows', Workflow],
              ['monitoring', 'Monitoring', Shield],
            ] as Array<[WorkspaceTab, string, typeof Terminal]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={wsTab === id}
              className={`vt-ws-tab${wsTab === id ? ' active' : ''}`}
              onClick={() => setWsTab(id)}
            >
              <Icon size={12} /> {label}
            </button>
          ))}
        </div>

        <div className="vt-ws-actions">
          <select
            className="vt-shell-select"
            value={theme}
            onChange={(e) => setTheme(e.target.value as TermTheme)}
            aria-label="Terminal theme"
          >
            <option value="graphite">Graphite</option>
            <option value="obsidian">Obsidian</option>
            <option value="emerald">Emerald</option>
          </select>
          <input
            type="range"
            min={11}
            max={15}
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            title={`Font size: ${fontSize}px`}
            style={{ width: 52 }}
          />
          <input
            type="range"
            min={70}
            max={100}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            title={`Opacity: ${opacity}%`}
            style={{ width: 52 }}
          />
          <button
            type="button"
            className="btn btn-icon"
            title="Split horizontally"
            onClick={() => toggleSplit('horizontal')}
          >
            <Columns2 size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            title="Split vertically"
            onClick={() => toggleSplit('vertical')}
          >
            <Rows2 size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            title="Toggle contextual intelligence panel"
            onClick={() => setSideOpen((v) => !v)}
          >
            <PanelRight size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            title={fullScreen ? 'Exit full screen' : 'Full screen workstation'}
            onClick={() => setFullScreen((v) => !v)}
          >
            {fullScreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      {waitingCount > 0 && (
        <div className="terminal-gate-banner waiting">
          <AlertTriangle size={14} />
          <span style={{ flex: 1 }}>
            {waitingCount} command{waitingCount === 1 ? '' : 's'} waiting for human approval before execution.
          </span>
          {onOpenApprovals && (
            <button type="button" className="btn" onClick={onOpenApprovals}>
              Open Approvals
            </button>
          )}
        </div>
      )}

      {/* VIEW 1: Multi-tab dual-mode Terminal */}
      {wsTab === 'terminal' && (
        <>
          <div className="vt-session-strip">
            {sessions.map((s) => (
              <div
                key={s.id}
                className={`vt-tab${activeId === s.id ? ' active' : ''}`}
                onClick={() => setActiveId(s.id)}
                onDoubleClick={() => setRenameId(s.id)}
              >
                <span className={`vt-tab-dot ${s.mode}`} />
                {renameId === s.id ? (
                  <input
                    className="vt-tab-rename"
                    autoFocus
                    defaultValue={s.name}
                    onBlur={(e) => {
                      updateSession(s.id, { name: e.target.value.trim() || s.name });
                      setRenameId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        updateSession(s.id, { name: (e.target as HTMLInputElement).value.trim() || s.name });
                        setRenameId(null);
                      }
                    }}
                  />
                ) : (
                  <span>{s.name}</span>
                )}
                {sessions.length > 1 && (
                  <button
                    type="button"
                    className="vt-mini-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(s.id);
                    }}
                    aria-label={`Close ${s.name}`}
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            ))}
            <button type="button" className="term-chip" onClick={() => addTab('shell')} disabled={sessions.length >= MAX_TABS}>
              <Plus size={11} /> Shell
            </button>
            <button type="button" className="term-chip" onClick={() => addTab('vcl')} disabled={sessions.length >= MAX_TABS}>
              <Sparkles size={11} /> VCL
            </button>
          </div>

          <div className={`vt-body${sideOpen ? ' with-side' : ''}`}>
            <div className={`vt-split vt-split-${splitMode}`}>
              {activeSession && (
                <div style={{ flex: splitMode === 'none' ? 1 : `0 0 ${splitRatio}%`, minWidth: 0, minHeight: 0 }}>
                  {renderPane(activeSession, true)}
                </div>
              )}
              {splitMode !== 'none' && splitId && (
                <>
                  <input
                    type="range"
                    min={25}
                    max={75}
                    value={splitRatio}
                    onChange={(e) => setSplitRatio(Number(e.target.value))}
                    className="vt-split-slider"
                    aria-label="Resize split panes"
                  />
                  <div style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
                    {renderPane(sessions.find((s) => s.id === splitId) ?? activeSession, false)}
                  </div>
                </>
              )}
            </div>

            {sideOpen && (
              <aside className="vt-side" aria-label="Terminal intelligence side panel">
                <div className="cell-label">Detected Shells ({shells.length})</div>
                <div className="vt-side-list">
                  {shells.map((sh) => (
                    <div key={sh.id} className="vt-side-item">
                      <span>{sh.name}</span>
                      <span className="badge ok">{sh.kind}</span>
                    </div>
                  ))}
                </div>
                <div className="cell-label" style={{ marginTop: 10 }}>VCL Quick Reference</div>
                <div className="vt-side-list">
                  {['v help', 'v status', 'v model list', 'v dev inspect', 'v pipeline run project-check'].map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      className="vt-side-cmd"
                      onClick={() => {
                        if (!activeSession) return;
                        updateSession(activeSession.id, { mode: 'vcl' });
                        setDrafts((d) => ({ ...d, [activeSession.id]: cmd }));
                      }}
                    >
                      {cmd}
                    </button>
                  ))}
                </div>
                <div className="cell-label" style={{ marginTop: 10 }}>Security Boundary</div>
                <div className="data-row-sub">
                  Allowlisted CWD only. Secrets redacted before logging. VCL never executes arbitrary shell commands.
                </div>
              </aside>
            )}
          </div>
        </>
      )}

      {/* VIEW 2: Active Processes Monitor */}
      {wsTab === 'processes' && (
        <div className="vt-subview">
          {processes.length === 0 ? (
            <div className="empty-state">No active terminal child processes running right now.</div>
          ) : (
            <div className="data-list">
              {processes.map((p) => (
                <div key={p.id} className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">{p.command}</div>
                    <div className="data-row-sub">
                      PID {p.pid ?? '?'} · {p.shell} · {p.cwd} · {(p.elapsed_ms / 1000).toFixed(1)}s
                    </div>
                  </div>
                  <span className="badge cyan">{p.status}</span>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      vinceApi.killTerminalProcess(p.id).then(() => loadMeta()).catch(() => {});
                    }}
                  >
                    <Square size={11} /> Terminate
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: AI Command Intelligence */}
      {wsTab === 'intelligence' && (
        <div className="vt-subview">
          <div className="section-meta" style={{ marginBottom: 8 }}>
            Local Ollama ({selectedModel || 'auto'}) translates intent into a previewed command. <strong>Never executes automatically.</strong>
          </div>
          <form
            style={{ display: 'flex', gap: 8, marginBottom: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              void handleAskAi();
            }}
          >
            <input
              className="form-input"
              style={{ flex: 1 }}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="e.g., find files larger than 10 MB in this project"
              disabled={!connected || aiBusy}
            />
            <button type="submit" className="btn btn-primary" disabled={!connected || aiBusy || !aiPrompt.trim()}>
              <Bot size={13} /> {aiBusy ? 'Thinking...' : 'Suggest Command'}
            </button>
          </form>
          {aiErr && <div className="terminal-error">{aiErr}</div>}
          {aiSuggestion && (
            <div className="vt-ai-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className={`badge ${aiSuggestion.risk === 'high' ? 'warn' : 'ok'}`}>
                  RISK: {aiSuggestion.risk.toUpperCase()}
                </span>
                <span className="section-meta">Model: {aiSuggestion.model_used}</span>
              </div>
              <pre className="vt-ai-cmd">{aiSuggestion.command || '(No executable command generated)'}</pre>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 10 }}>
                {aiSuggestion.explanation}
              </div>
              {aiSuggestion.command && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      if (!activeSession) return;
                      updateSession(activeSession.id, { mode: aiSuggestion.requires_approval ? 'admin' : 'shell' });
                      setDrafts((d) => ({ ...d, [activeSession.id]: aiSuggestion.command }));
                      setWsTab('terminal');
                    }}
                  >
                    Load into Terminal
                  </button>
                  <button
                    type="button"
                    className={`btn ${aiSuggestion.requires_approval ? 'term-btn-admin' : 'btn-primary'}`}
                    onClick={() => {
                      if (!activeSession) return;
                      setWsTab('terminal');
                      void executeInSession(
                        { ...activeSession, mode: aiSuggestion.requires_approval ? 'admin' : 'shell' },
                        aiSuggestion.command,
                      );
                    }}
                  >
                    <Play size={12} /> {aiSuggestion.requires_approval ? 'Queue for Approval' : 'Run Previewed Command'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW 4: Projects & Toolchain Detection */}
      {wsTab === 'projects' && (
        <div className="vt-subview">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            {authorizedFolders.map((f) => (
              <button
                key={f.path}
                type="button"
                className="btn"
                disabled={projectBusy}
                onClick={() => void handleDetectProject(f.path)}
              >
                <FolderGit2 size={12} /> Detect {f.path.split('\\').pop() || f.path}
              </button>
            ))}
          </div>
          {projectErr && <div className="terminal-error">{projectErr}</div>}
          {!projectInfo ? (
            <div className="empty-state">Select an authorized folder above to detect toolchain, manifests, git status, and test/build commands.</div>
          ) : (
            <div className="vt-ai-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong>{projectInfo.project_type}</strong>
                <span className="badge cyan">{projectInfo.git_branch ?? 'no git'}</span>
              </div>
              <div className="data-row-sub">Path: {projectInfo.path}</div>
              <div className="data-row-sub">Manifests: {projectInfo.manifest_files.join(', ') || 'none'}</div>
              <div className="data-row-sub" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>
                Git: {projectInfo.git_status ?? 'n/a'}
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                {projectInfo.build_command && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      if (!activeSession) return;
                      updateSession(activeSession.id, { mode: 'shell', cwd: projectInfo.path });
                      setDrafts((d) => ({ ...d, [activeSession.id]: projectInfo.build_command ?? '' }));
                      setWsTab('terminal');
                    }}
                  >
                    Load Build: <code>{projectInfo.build_command}</code>
                  </button>
                )}
                {projectInfo.test_command && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      if (!activeSession) return;
                      updateSession(activeSession.id, { mode: 'shell', cwd: projectInfo.path });
                      setDrafts((d) => ({ ...d, [activeSession.id]: projectInfo.test_command ?? '' }));
                      setWsTab('terminal');
                    }}
                  >
                    Load Test: <code>{projectInfo.test_command}</code>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 5: Searchable Execution History */}
      {wsTab === 'history' && (
        <div className="vt-subview">
          <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 180 }}>
              <Search size={13} color="var(--text-muted)" />
              <input
                className="form-input"
                style={{ flex: 1 }}
                placeholder="Search commands, stdout, stderr, cwd..."
                value={histQuery}
                onChange={(e) => setHistQuery(e.target.value)}
              />
            </div>
            {(['all', 'normal', 'admin', 'failed'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={`btn${histFilter === f ? ' btn-primary' : ''}`}
                onClick={() => setHistFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          {filteredHistory.length === 0 ? (
            <div className="empty-state">No matching persisted commands.</div>
          ) : (
            <div className="data-list" style={{ maxHeight: 300, overflowY: 'auto' }}>
              {filteredHistory.map((h) => (
                <div key={h.id} className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                      {h.command}
                    </div>
                    <div className="data-row-sub">
                      {h.mode} · {h.shell ?? 'pwsh'} · exit {h.exit_code ?? '-'} · {h.duration_ms}ms · {h.cwd}
                    </div>
                  </div>
                  <span className={`badge ${h.status === 'COMPLETED' ? 'ok' : h.status === 'WAITING_FOR_APPROVAL' ? 'warn' : 'err'}`}>
                    {h.status}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      if (!activeSession) return;
                      updateSession(activeSession.id, { mode: h.mode === 'admin' ? 'admin' : 'shell', cwd: h.cwd });
                      setDrafts((d) => ({ ...d, [activeSession.id]: h.command }));
                      setWsTab('terminal');
                    }}
                  >
                    Reuse
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 6: Workflows (Pipelines & VCL Aliases) */}
      {wsTab === 'workflows' && (
        <div className="vt-subview two-col">
          <div>
            <div className="cell-label" style={{ marginBottom: 6 }}>Built-in Safe VCL Pipelines</div>
            <div className="data-list">
              {pipelines.map((pl) => (
                <div key={pl.id} className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">{pl.name}</div>
                    <div className="data-row-sub">{pl.description}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      const res = await vinceApi.executeVcl({
                        input: `v pipeline run ${pl.name}`,
                        cwd: activeSession?.cwd || null,
                      });
                      setPipelineOut(res);
                    }}
                  >
                    <Play size={11} /> Run
                  </button>
                </div>
              ))}
            </div>
            {pipelineOut && (
              <pre className="vt-vcl-out" style={{ marginTop: 10 }}>
                {pipelineOut.output}
              </pre>
            )}
          </div>
          <div>
            <div className="cell-label" style={{ marginBottom: 6 }}>VCL Aliases</div>
            <form
              style={{ display: 'flex', gap: 6, marginBottom: 8 }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (!aliasName.trim() || !aliasExp.trim()) return;
                await vinceApi.saveVclAlias(aliasName.trim(), aliasExp.trim());
                setAliasName('');
                setAliasExp('');
                await loadMeta();
              }}
            >
              <input
                className="form-input"
                style={{ width: 90 }}
                placeholder="name"
                value={aliasName}
                onChange={(e) => setAliasName(e.target.value)}
              />
              <input
                className="form-input"
                style={{ flex: 1 }}
                placeholder="VCL command (e.g. system health)"
                value={aliasExp}
                onChange={(e) => setAliasExp(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">Save</button>
            </form>
            <div className="data-list">
              {aliases.map((a) => (
                <div key={a.name} className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">{a.name}</div>
                    <div className="data-row-sub">&rarr; {a.expansion}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-icon"
                    onClick={async () => {
                      await vinceApi.deleteVclAlias(a.name);
                      await loadMeta();
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              {aliases.length === 0 && <div className="empty-state">No VCL aliases saved yet.</div>}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 7: Monitoring */}
      {wsTab === 'monitoring' && (
        <div className="vt-subview">
          <div className="core-readout">
            <div className="core-cell">
              <div className="cell-label">Host CPU</div>
              <div className="cell-value">{health?.cpu_usage_pct != null ? `${health.cpu_usage_pct.toFixed(1)}%` : 'n/a'}</div>
            </div>
            <div className="core-cell">
              <div className="cell-label">RAM Used</div>
              <div className="cell-value">
                {health?.ram_used_mb != null && health?.ram_total_mb != null
                  ? `${(health.ram_used_mb / 1024).toFixed(1)} / ${(health.ram_total_mb / 1024).toFixed(1)} GB`
                  : 'n/a'}
              </div>
            </div>
            <div className="core-cell">
              <div className="cell-label">Disk Free</div>
              <div className="cell-value">{health?.disk_free_gb != null ? `${health.disk_free_gb.toFixed(1)} GB` : 'n/a'}</div>
            </div>
          </div>
          <div className="data-list" style={{ marginTop: 10 }}>
            <div className="data-row">
              <div className="data-row-main">
                <div className="data-row-title">Active tracked terminal processes</div>
                <div className="data-row-sub">Real OS PID tracking with timeout &amp; taskkill cancellation</div>
              </div>
              <span className="badge cyan">{processes.length}</span>
            </div>
            <div className="data-row">
              <div className="data-row-main">
                <div className="data-row-title">Pending approvals</div>
                <div className="data-row-sub">Admin (UAC) &amp; destructive commands paused before execution</div>
              </div>
              <span className={`badge ${waitingCount > 0 ? 'warn' : 'ok'}`}>{waitingCount}</span>
            </div>
            <div className="data-row">
              <div className="data-row-main">
                <div className="data-row-title">Execution sandboxing note</div>
                <div className="data-row-sub">
                  Allowlist CWD enforcement, secret redaction, and approval gates are active; full OS container sandboxing is NOT claimed.
                </div>
              </div>
              <span className="badge ok">HONEST POLICY</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
