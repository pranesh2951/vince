import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Edit3,
  FolderPlus,
  GitBranch,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ActivityTimeline } from './components/ActivityTimeline';
import { AuraCore } from './components/AuraCore';
import { AutomationStudio } from './components/AutomationStudio';
import { CommandBar } from './components/CommandBar';
import { ContextPanel } from './components/ContextPanel';
import { ConversationPanel } from './components/ConversationPanel';
import { LivingOrbitHub, type OrbitModuleId } from './components/LivingOrbitHub';
import { ModelRoutingDiagram } from './components/ModelRoutingDiagram';
import { NavRail } from './components/NavRail';
import { BrainConfigPanel, EmotionPanel, N8nPanel } from './components/SketchPanels';
import { TelemetrySparkline } from './components/TelemetrySparkline';
import { TelemetryStrip } from './components/TelemetryStrip';
import { TopBar } from './components/TopBar';
import { VinceTerminal } from './components/VinceTerminal';
import { VoiceWaveform } from './components/VoiceWaveform';
import { useAuraEvents, useDerivedAuraState } from './hooks/useAuraEvents';
import { useJarvisVoice } from './hooks/useJarvisVoice';
import { useVoiceprint } from './hooks/useVoiceprint';
import { vinceApi } from './services/api';
import type {
  ChatMessage,
  ConversationSummary,
  DashboardState,
  DevInspectResponse,
  IndexedChunk,
  MemoryItem,
  MultimodalResponse,
  NavId,
  QuizResponse,
  ResearchReport,
  TaskRecord,
  TerminalEntry,
  ToolInfo,
  ToolResult,
  VoiceStatus,
} from './types/vince';

const INITIAL_STATE: DashboardState = {
  connected: false,
  lastError: null,
  health: null,
  tasks: [],
  approvals: [],
  memories: [],
  authorizedFolders: [],
  auditLogs: [],
};

const STATE_BADGE: Record<string, string> = {
  COMPLETED: 'ok',
  RUNNING: 'cyan',
  PLANNING: 'cyan',
  VERIFYING: 'cyan',
  WAITING_FOR_APPROVAL: 'warn',
  FAILED: 'err',
  CANCELLED: '',
};

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionInstance;

export function App() {
  const [nav, setNav] = useState<NavId>('overview');
  const [orbitMode, setOrbitMode] = useState(true);
  const [orbitDrawer, setOrbitDrawer] = useState<OrbitModuleId | null>(null);
  const [brainMode, setBrainMode] = useState<'local' | 'api'>('local');
  const [state, setState] = useState<DashboardState>(INITIAL_STATE);
  const [selectedModel, setSelectedModel] = useState('');
  const [contextCollapsed, setContextCollapsed] = useState(false);
  const [mobileContextOpen, setMobileContextOpen] = useState(false);
  const [commandDraft, setCommandDraft] = useState('');

  // Memory & RAG state
  const [memKind, setMemKind] = useState<MemoryItem['kind']>('semantic');
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memSearch, setMemSearch] = useState('');
  const [memStatus, setMemStatus] = useState<string | null>(null);
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [editingContent, setEditingContent] = useState('');

  // Developer / Allowlist / RAG indexing state
  const [folderInput, setFolderInput] = useState('');
  const [folderAccess, setFolderAccess] = useState<'read' | 'read-write'>('read');
  const [devStatus, setDevStatus] = useState<string | null>(null);
  const [ragQuery, setRagQuery] = useState('');
  const [ragHits, setRagHits] = useState<IndexedChunk[]>([]);
  const [indexing, setIndexing] = useState(false);

  // Tools / Automation state
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [toolBusyId, setToolBusyId] = useState<string | null>(null);
  const [lastToolResult, setLastToolResult] = useState<ToolResult | null>(null);

  // Learning state
  const [quizTopic, setQuizTopic] = useState('');
  const [quizDepth, setQuizDepth] = useState<'beginner' | 'intermediate' | 'deep'>('intermediate');
  const [quizMode, setQuizMode] = useState<'explain' | 'quiz'>('explain');
  const [quizBusy, setQuizBusy] = useState(false);
  const [quizOut, setQuizOut] = useState<QuizResponse | null>(null);
  const [quizErr, setQuizErr] = useState<string | null>(null);

  // Research state
  const [resUrl, setResUrl] = useState('');
  const [resText, setResText] = useState('');
  const [resQuestion, setResQuestion] = useState('');
  const [resBusy, setResBusy] = useState(false);
  const [resReports, setResReports] = useState<ResearchReport[]>([]);
  const [resErr, setResErr] = useState<string | null>(null);

  // Multimodal image/doc state
  const [mmFile, setMmFile] = useState<File | null>(null);
  const [mmPrompt, setMmPrompt] = useState('Describe what you see and extract key details.');
  const [mmBusy, setMmBusy] = useState(false);
  const [mmOut, setMmOut] = useState<MultimodalResponse | null>(null);
  const [mmErr, setMmErr] = useState<string | null>(null);

  // Voice state
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState('');
  const [ttsText, setTtsText] = useState('At your service. VINCE local intelligence systems are online and standing by.');
  const [calStep, setCalStep] = useState(0);
  const [calBusy, setCalBusy] = useState(false);
  const [calResult, setCalResult] = useState<{
    target_phrase: string;
    heard: string;
    confidence: number;
    matched: boolean;
    error: string | null;
  } | null>(null);
  const CAL_PHRASES = [
    'Vince open my workspace',
    'Vince check system health',
    'Vince volume up',
  ];
  const micStreamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  // Rolling real telemetry history (last 30 samples, zero fake points)
  const [cpuSamples, setCpuSamples] = useState<number[]>([]);
  const [ramSamples, setRamSamples] = useState<number[]>([]);

  // Persistent multi-turn conversations
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [convMessages, setConvMessages] = useState<ChatMessage[]>([]);
  const [convSending, setConvSending] = useState(false);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const convAbortRef = useRef<AbortController | null>(null);

  // Developer repo inspection & inbuilt two-way terminal
  const [repoInfo, setRepoInfo] = useState<DevInspectResponse | null>(null);
  const [repoBusy, setRepoBusy] = useState(false);
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([]);

  const refresh = useCallback(async () => {
    try {
      const [
        health,
        tasks,
        approvals,
        memories,
        authorizedFolders,
        auditLogs,
        toolList,
        reports,
        vs,
        convs,
        termHist,
      ] = await Promise.all([
        vinceApi.getHealth(),
        vinceApi.listTasks(),
        vinceApi.listApprovals(),
        vinceApi.listMemories(memSearch || undefined),
        vinceApi.listAuthorizedFolders(),
        vinceApi.listAuditLogs(),
        vinceApi.listTools(),
        vinceApi.listResearchReports(),
        vinceApi.getVoiceStatus(),
        vinceApi.listConversations(),
        vinceApi.listTerminalHistory(),
      ]);
      setState({
        connected: true,
        lastError: null,
        health,
        tasks,
        approvals,
        memories,
        authorizedFolders,
        auditLogs,
      });
      setTools(toolList);
      setResReports(reports);
      setVoiceStatus(vs);
      setConversations(convs);
      setTerminalEntries(termHist);
      if (health.cpu_usage_pct != null) {
        setCpuSamples((prev) => [...prev.slice(-29), health.cpu_usage_pct as number]);
      }
      if (health.ram_used_mb != null && health.ram_total_mb) {
        const pct = (health.ram_used_mb / health.ram_total_mb) * 100;
        setRamSamples((prev) => [...prev.slice(-29), pct]);
      }
      setActiveConvId((prev) => prev ?? convs[0]?.id ?? null);
      setSelectedModel((prev) => {
        if (prev && health.models.some((m) => m.id === prev)) return prev;
        return health.models[0]?.id ?? '';
      });
    } catch (err) {
      setState((prev) => ({
        ...prev,
        connected: false,
        health: null,
        lastError: err instanceof Error ? err.message : 'Unable to reach vince-core',
      }));
    }
  }, [memSearch]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      void refresh();
    }, 5000);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    return () => {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      recognitionRef.current?.stop();
      convAbortRef.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    if (!activeConvId || !state.connected) {
      setConvMessages([]);
      return;
    }
    let alive = true;
    vinceApi
      .listConvMessages(activeConvId)
      .then((msgs) => {
        if (alive) setConvMessages(msgs);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeConvId, state.connected]);

  async function handleNewConversation() {
    const conv = await vinceApi.createConversation({
      title: 'New session',
      model: selectedModel || null,
    });
    setActiveConvId(conv.id);
    setConvMessages([]);
    await refresh();
  }

  async function handleDeleteConversation(id: string) {
    await vinceApi.deleteConversation(id);
    if (activeConvId === id) {
      setActiveConvId(null);
      setConvMessages([]);
    }
    await refresh();
  }

  async function handleSendConvMessage(content: string) {
    let cid = activeConvId;
    if (!cid) {
      const conv = await vinceApi.createConversation({
        title: content.slice(0, 44),
        model: selectedModel || null,
      });
      cid = conv.id;
      setActiveConvId(cid);
    }
    setConvSending(true);
    const ac = new AbortController();
    convAbortRef.current = ac;
    try {
      const res = await vinceApi.sendConvMessage(
        cid,
        { content, model: selectedModel || null },
        ac.signal,
      );
      setConvMessages((prev) => [...prev, res.user_message, res.assistant_message]);
      if (res.assistant_message.latency_ms != null) {
        setLastLatencyMs(res.assistant_message.latency_ms);
      }
      await refresh();
    } finally {
      setConvSending(false);
      convAbortRef.current = null;
    }
  }

  async function handleSummarizeConv() {
    if (!activeConvId) return;
    await vinceApi.summarizeConversation(activeConvId);
    await refresh();
  }

  const voiceprint = useVoiceprint();

  const jarvis = useJarvisVoice({
    verifySpeaker: voiceprint.enabled ? voiceprint.verifyOwner : undefined,
    onCommand: async (spokenText) => {
      const lower = spokenText.toLowerCase().trim();

      // 1. Instant VINCE dashboard navigation commands
      const uiNavMap: Array<[string[], NavId, string]> = [
        [['open overview', 'go home', 'show core'], 'overview', 'Opening Overview.'],
        [['open intelligence', 'open chat'], 'intelligence', 'Opening Intelligence workspace.'],
        [['open voice', 'voice settings'], 'voice', 'Opening Voice control panel.'],
        [['open research'], 'research', 'Opening Research engine.'],
        [['open developer', 'open terminal', 'show terminal'], 'developer', 'Opening Developer and Terminal workstation.'],
        [['open learning', 'open tutor'], 'learning', 'Opening Learning engine.'],
        [['open memory', 'show memory'], 'memory', 'Opening Memory store.'],
        [['open automation', 'open approvals', 'show approvals'], 'automation', 'Opening Automation and Approvals.'],
        [['open system', 'system monitor', 'show telemetry'], 'system', 'Opening System health monitor.'],
        [['open settings', 'open security'], 'settings', 'Opening Settings and security policy.'],
      ];
      for (const [phrases, target, reply] of uiNavMap) {
        if (phrases.some((p) => lower.includes(p))) {
          setNav(target);
          return reply;
        }
      }

      // 2. Allowlisted Windows laptop navigation (apps, folders, volume, media, windows, web)
      try {
        const navRes = await vinceApi.runVoiceAction(spokenText);
        if (navRes.handled) {
          void refresh();
          return navRes.reply;
        }
      } catch {
        // fall through to Ollama if backend action route unavailable
      }

      // 3. Ultra-low-latency fast spoken reply (Ollama keep_alive: 30m, think: false, 1-2 crisp sentences!)
      const recentTurns: Array<{ role: 'user' | 'assistant'; content: string }> = convMessages
        .slice(-6)
        .map((m) => ({ role: m.role, content: m.content }));
      const fast = await vinceApi.fastVoiceReply({
        text: spokenText,
        model: selectedModel || null,
        history: recentTurns,
      });
      setLastLatencyMs(fast.latency_ms);
      void refresh();
      return fast.reply;
    },
  });

  // Automatically start/stop rolling voiceprint monitor alongside Wake Word
  useEffect(() => {
    if (jarvis.wakeEnabled && voiceprint.enabled) {
      void voiceprint.startMonitor();
    } else {
      voiceprint.stopMonitor();
    }
  }, [jarvis.wakeEnabled, voiceprint.enabled, voiceprint.startMonitor, voiceprint.stopMonitor]);

  function handleSpeak(text: string) {
    void jarvis.speak(text);
  }

  function handleStopSpeak() {
    jarvis.stopSpeaking();
  }

  async function handleRunTerminal(payload: {
    command: string;
    cwd?: string | null;
    elevated: boolean;
    shell?: string | null;
    session_id?: string | null;
    timeout_secs?: number | null;
  }): Promise<TerminalEntry> {
    const entry = await vinceApi.runTerminal(payload);
    await refresh();
    return entry;
  }

  async function handleInspectRepo(path: string) {
    setRepoBusy(true);
    setDevStatus(null);
    try {
      const info = await vinceApi.inspectRepo(path);
      setRepoInfo(info);
    } catch (err) {
      setDevStatus(err instanceof Error ? err.message : 'Inspection denied or failed.');
    } finally {
      setRepoBusy(false);
    }
  }

  function exportReportMarkdown(report: ResearchReport) {
    const md = `# Research Report\n\n- **Question:** ${report.question}\n- **Source:** ${report.source}\n- **Model:** ${report.model_used}\n- **Excerpt chars:** ${report.excerpt_chars}\n- **Created:** ${report.created_at}\n\n## Findings\n\n${report.summary}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vince-research-${report.id.slice(0, 8)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const activeTask: TaskRecord | null = useMemo(() => {
    return (
      state.tasks.find((t) =>
        ['RUNNING', 'VERIFYING', 'WAITING_FOR_APPROVAL', 'PLANNING', 'CREATED'].includes(t.state),
      ) ?? null
    );
  }, [state.tasks]);

  const allEvents = useMemo(() => {
    return state.tasks
      .flatMap((t) => t.events)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, 20);
  }, [state.tasks]);

  const pendingApprovals = state.approvals.filter((a) => a.status === 'PENDING').length;

  const { events: sseEvents, sseConnected } = useAuraEvents(state.connected);

  const ingestTranscript = jarvis.ingestTranscriptEvent;
  const proactiveSpeak = jarvis.speak;
  const proactiveOn = jarvis.proactiveEnabled && jarvis.wakeEnabled;
  const lastProactiveIdRef = useRef<string>('');
  // Feed real offline Whisper transcripts & proactive event announcements from SSE
  useEffect(() => {
    const latest = sseEvents[0];
    if (!latest) return;
    if (latest.event_type === 'VOICE_TRANSCRIPT') {
      ingestTranscript(latest.id, latest.summary);
      return;
    }
    if (
      proactiveOn &&
      latest.id !== lastProactiveIdRef.current &&
      !jarvis.speaking
    ) {
      if (latest.event_type === 'APPROVAL_REQUIRED') {
        lastProactiveIdRef.current = latest.id;
        void proactiveSpeak(`Heads up. ${latest.summary}.`);
      } else if (latest.event_type === 'TASK_COMPLETED' && latest.source === 'automation') {
        lastProactiveIdRef.current = latest.id;
        void proactiveSpeak(`Done. ${latest.summary}.`);
      }
    }
  }, [sseEvents, ingestTranscript, proactiveOn, proactiveSpeak, jarvis.speaking]);

  async function handleRunCalibrationStep(phrase: string) {
    setCalBusy(true);
    setCalResult(null);
    try {
      const recRes = await vinceApi.calibrateListen(phrase, 8, jarvis.sttModel);
      setCalResult(recRes);
      if (recRes.matched && calStep < CAL_PHRASES.length - 1) {
        setCalStep((s) => s + 1);
      }
    } catch (err) {
      setCalResult({
        target_phrase: phrase,
        heard: '',
        confidence: 0,
        matched: false,
        error: err instanceof Error ? err.message : 'Calibration request failed.',
      });
    } finally {
      setCalBusy(false);
    }
  }
  const aura = useDerivedAuraState({
    connected: state.connected,
    health: state.health,
    tasks: state.tasks,
    approvals: state.approvals,
    micActive: micActive || jarvis.wakePhase === 'LISTENING',
    speaking: jarvis.speaking,
    inferenceActive: convSending || quizBusy || resBusy || mmBusy || jarvis.wakePhase === 'THINKING',
    sseEvents,
  });

  async function handleSubmitTask(prompt: string, attachments: string[]) {
    await vinceApi.submitTask(prompt, selectedModel || null, attachments);
    await refresh();
  }

  async function handleCancelTask(taskId: string) {
    await vinceApi.cancelTask(taskId);
    await refresh();
  }

  async function handleDecideApproval(id: string, approved: boolean) {
    await vinceApi.decideApproval(id, approved);
    await refresh();
  }

  async function handleCreateMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim()) return;
    setMemStatus(null);
    try {
      await vinceApi.createMemory({
        kind: memKind,
        title: memTitle.trim(),
        content: memContent.trim(),
        source: 'user-entry',
      });
      setMemTitle('');
      setMemContent('');
      setMemStatus('Saved to local SQLite memory store.');
      await refresh();
    } catch (err) {
      setMemStatus(err instanceof Error ? err.message : 'Failed to save memory.');
    }
  }

  async function handleSaveEditMemory(id: string) {
    try {
      await vinceApi.updateMemory(id, {
        title: editingTitle.trim(),
        content: editingContent.trim(),
      });
      setEditingMemId(null);
      setMemStatus('Memory updated (version incremented).');
      await refresh();
    } catch (err) {
      setMemStatus(err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function handleDeleteMemory(id: string) {
    await vinceApi.deleteMemory(id);
    await refresh();
  }

  async function handleGrantFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!folderInput.trim()) return;
    setDevStatus(null);
    try {
      await vinceApi.grantFolder(folderInput.trim(), folderAccess);
      setFolderInput('');
      setDevStatus('Folder authorized and logged to audit history.');
      await refresh();
    } catch (err) {
      setDevStatus(err instanceof Error ? err.message : 'Folder grant rejected.');
    }
  }

  async function handleRevokeFolder(path: string) {
    setDevStatus(null);
    try {
      await vinceApi.revokeFolder(path);
      setDevStatus(`Revoked access and removed indexed chunks for ${path}`);
      await refresh();
    } catch (err) {
      setDevStatus(err instanceof Error ? err.message : 'Revoke failed.');
    }
  }

  async function handleRunIndex() {
    setIndexing(true);
    setDevStatus(null);
    try {
      const res = await vinceApi.indexAuthorizedFolders();
      setDevStatus(
        `Indexed ${res.files_indexed}/${res.files_scanned} files into ${res.chunks_stored} chunks (skipped ${res.skipped_sensitive} sensitive).`,
      );
      await refresh();
    } catch (err) {
      setDevStatus(err instanceof Error ? err.message : 'Indexing failed.');
    } finally {
      setIndexing(false);
    }
  }

  async function handleSearchRag(e: React.FormEvent) {
    e.preventDefault();
    try {
      const hits = await vinceApi.searchIndexed(ragQuery.trim());
      setRagHits(hits);
    } catch (err) {
      setDevStatus(err instanceof Error ? err.message : 'RAG search failed.');
    }
  }

  async function handleRunTool(id: string) {
    setToolBusyId(id);
    try {
      const res = await vinceApi.runTool(id);
      setLastToolResult(res);
      await refresh();
    } catch (err) {
      setLastToolResult({
        tool_id: id,
        status: 'FAILED',
        output: err instanceof Error ? err.message : 'Tool execution error',
        task_id: null,
      });
    } finally {
      setToolBusyId(null);
    }
  }

  async function handleGenerateLearning(e: React.FormEvent) {
    e.preventDefault();
    if (!quizTopic.trim()) return;
    setQuizBusy(true);
    setQuizErr(null);
    try {
      const res = await vinceApi.generateLearning({
        topic: quizTopic.trim(),
        depth: quizDepth,
        mode: quizMode,
        model: selectedModel || null,
      });
      setQuizOut(res);
    } catch (err) {
      setQuizErr(err instanceof Error ? err.message : 'Learning request failed.');
    } finally {
      setQuizBusy(false);
    }
  }

  async function handleAnalyzeResearch(e: React.FormEvent) {
    e.preventDefault();
    if (!resQuestion.trim()) return;
    setResBusy(true);
    setResErr(null);
    try {
      await vinceApi.analyzeResearch({
        url: resUrl.trim() || undefined,
        text: resText.trim() || undefined,
        question: resQuestion.trim(),
        model: selectedModel || null,
      });
      setResQuestion('');
      setResUrl('');
      setResText('');
      await refresh();
    } catch (err) {
      setResErr(err instanceof Error ? err.message : 'Research analysis failed.');
    } finally {
      setResBusy(false);
    }
  }

  async function handleAnalyzeMultimodal(e: React.FormEvent) {
    e.preventDefault();
    if (!mmFile || !mmPrompt.trim()) return;
    setMmBusy(true);
    setMmErr(null);
    setMmOut(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read local file'));
        reader.readAsDataURL(mmFile);
      });
      const res = await vinceApi.analyzeMultimodal({
        filename: mmFile.name,
        mime_type: mmFile.type || 'application/octet-stream',
        data_base64: dataUrl,
        prompt: mmPrompt.trim(),
        model: selectedModel || null,
      });
      setMmOut(res);
      await refresh();
    } catch (err) {
      setMmErr(err instanceof Error ? err.message : 'Multimodal analysis failed.');
    } finally {
      setMmBusy(false);
    }
  }

  async function toggleMic() {
    setMicError(null);
    if (micActive) {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setMicActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      setMicActive(true);

      const w = window as unknown as {
        SpeechRecognition?: SpeechCtor;
        webkitSpeechRecognition?: SpeechCtor;
      };
      const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (Ctor) {
        const rec = new Ctor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-US';
        rec.onresult = (ev) => {
          const text = Array.from(ev.results)
            .map((r) => r[0].transcript)
            .join(' ');
          setTranscript(text);
        };
        rec.onerror = (ev) => {
          setMicError(`Speech recognition note: ${ev.error}`);
        };
        rec.onend = () => {
          recognitionRef.current = null;
        };
        recognitionRef.current = rec;
        rec.start();
      }
    } catch (err) {
      setMicError(
        err instanceof Error
          ? `Microphone unavailable: ${err.message}`
          : 'Microphone access denied or unavailable.',
      );
    }
  }

  function handleOpenOrbitNode(id: OrbitModuleId) {
    if (id === 'brain' || id === 'emotion' || id === 'n8n' || id === 'manager') {
      setOrbitDrawer(id);
      return;
    }
    const targetMap: Partial<Record<OrbitModuleId, NavId>> = {
      teacher: 'learning',
      research: 'research',
      voice: 'voice',
      automation: 'automation',
      files: 'developer',
      resources: 'system',
    };
    const nextNav = targetMap[id];
    if (nextNav) {
      setOrbitDrawer(null);
      setNav(nextNav);
      setOrbitMode(false);
    }
  }

  function handleToggleContext() {
    if (window.innerWidth <= 900) {
      setMobileContextOpen((v) => !v);
    } else {
      setContextCollapsed((v) => !v);
    }
  }

  if (orbitMode) {
    return (
      <>
        <LivingOrbitHub
          connected={state.connected}
          sseConnected={sseConnected}
          health={state.health}
          tasks={state.tasks}
          aura={aura}
          sseEvents={sseEvents}
          brainMode={brainMode}
          activeModelLabel={selectedModel}
          voiceLockEnabled={voiceprint.enabled}
          wakeEnabled={jarvis.wakeEnabled}
          wakePhase={jarvis.wakePhase}
          pendingApprovals={pendingApprovals}
          micStream={micStreamRef.current}
          onToggleWake={jarvis.toggleWakeWord}
          onOpenNode={handleOpenOrbitNode}
          onOpenClassicView={() => setOrbitMode(false)}
        />

        {orbitDrawer && (
          <div
            className="orbit-drawer-backdrop"
            onClick={() => setOrbitDrawer(null)}
            role="dialog"
            aria-label="VINCE module drawer"
          >
            <div className="orbit-drawer" onClick={(e) => e.stopPropagation()}>
              <div className="section-head" style={{ marginBottom: 4 }}>
                <h2 className="section-title" style={{ fontSize: 16 }}>
                  {orbitDrawer === 'brain' && 'Central Brain — AI Model or API Key'}
                  {orbitDrawer === 'emotion' && 'Biggychan'}
                  {orbitDrawer === 'n8n' && 'Automation → n8n'}
                  {orbitDrawer === 'manager' && 'Personal Assistant + Manager'}
                </h2>
                <button type="button" className="btn btn-icon" onClick={() => setOrbitDrawer(null)} aria-label="Close drawer">
                  <X size={16} />
                </button>
              </div>

              {orbitDrawer === 'brain' && (
                <BrainConfigPanel
                  ollamaModels={(state.health?.models ?? []).map((m) => m.id)}
                  selectedModel={selectedModel}
                  onSelectModel={setSelectedModel}
                  onConfigChanged={setBrainMode}
                />
              )}

              {orbitDrawer === 'emotion' && (
                <EmotionPanel
                  selectedModel={selectedModel}
                  onUsePrompt={(p) => {
                    setCommandDraft(p);
                    setOrbitDrawer(null);
                    setNav('overview');
                    setOrbitMode(false);
                  }}
                />
              )}

              {orbitDrawer === 'n8n' && <N8nPanel onRefresh={refresh} />}

              {orbitDrawer === 'manager' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="section-meta">
                    On-demand permission approvals, active tasks, and daily control.
                  </div>
                  <div className="cell-label">Pending Permission Requests ({pendingApprovals})</div>
                  {state.approvals.filter((a) => a.status === 'PENDING').length === 0 ? (
                    <div className="empty-state">Firewall clear — no pending permission requests.</div>
                  ) : (
                    <div className="data-list">
                      {state.approvals
                        .filter((a) => a.status === 'PENDING')
                        .map((ap) => (
                          <div key={ap.id} className="data-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                            <div className="data-row-title">{ap.action}</div>
                            <div className="data-row-sub">{ap.scope} · risk: {ap.risk}</div>
                            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                              <button type="button" className="btn btn-primary" onClick={() => void handleDecideApproval(ap.id, true)}>
                                Approve
                              </button>
                              <button type="button" className="btn btn-danger" onClick={() => void handleDecideApproval(ap.id, false)}>
                                Deny
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                  <div className="cell-label" style={{ marginTop: 6 }}>Recent Tasks ({state.tasks.length})</div>
                  <div className="data-list">
                    {state.tasks.slice(0, 6).map((t) => (
                      <div key={t.id} className="data-row">
                        <div className="data-row-main">
                          <div className="data-row-title">{t.prompt}</div>
                          <div className="data-row-sub">{t.intent}</div>
                        </div>
                        <span className={`badge ${STATE_BADGE[t.state] ?? ''}`}>{t.state}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setOrbitDrawer(null);
                      setNav('developer');
                      setOrbitMode(false);
                    }}
                  >
                    Open Terminal &amp; Files
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div
      className={`app-shell${contextCollapsed ? ' context-collapsed' : ''}${mobileContextOpen ? ' mobile-context-open' : ''}`}
    >
      <TopBar
        connected={state.connected}
        health={state.health}
        selectedModel={selectedModel}
        pendingApprovals={pendingApprovals}
        wakeEnabled={jarvis.wakeEnabled}
        wakePhase={jarvis.wakePhase}
        onToggleWake={jarvis.toggleWakeWord}
        onToggleContext={handleToggleContext}
      />

      <NavRail
        active={nav}
        onSelect={(id) => {
          setNav(id);
          setMobileContextOpen(false);
        }}
        pendingApprovals={pendingApprovals}
        connected={state.connected}
      />

      <main className="main-workspace">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <button type="button" className="orbit-chip is-ok" onClick={() => setOrbitMode(true)}>
            &larr; Living Core Orbit
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="term-chip" onClick={() => { setOrbitMode(true); setOrbitDrawer('brain'); }}>
              Brain: {brainMode === 'api' ? 'API Key' : 'Ollama'}
            </button>
            <button type="button" className="term-chip" onClick={() => { setOrbitMode(true); setOrbitDrawer('emotion'); }}>
              Biggychan
            </button>
            <button type="button" className="term-chip" onClick={() => { setOrbitMode(true); setOrbitDrawer('n8n'); }}>
              n8n Webhook
            </button>
          </div>
        </div>
        {!state.connected && (
          <div className="notice-banner" role="status">
            <span>
              VINCE Rust core is not running at <code>127.0.0.1:8787</code>. Metrics, tasks, and
              memory remain explicitly offline (no simulated data is shown).
            </span>
            <button type="button" className="btn" onClick={() => void refresh()}>
              <RefreshCw size={12} /> Retry
            </button>
          </div>
        )}

        {nav === 'overview' && (
          <>
            <div className="view-header overview-hero-head">
              <div>
                <h1 className="view-title">VINCE</h1>
                <p className="view-subtitle">
                  Local-first intelligence core · synchronized live via SSE &amp; Ollama.
                </p>
              </div>
              <button type="button" className="btn" onClick={() => void refresh()}>
                <RefreshCw size={12} /> Refresh
              </button>
            </div>

            {/* Dominant centered Aura Core / Arc centerpiece */}
            <AuraCore
              connected={state.connected}
              sseConnected={sseConnected}
              health={state.health}
              tasks={state.tasks}
              selectedModel={selectedModel}
              models={state.health?.models ?? []}
              onSelectModel={setSelectedModel}
              aura={aura}
              sseEvents={sseEvents}
              micActive={micActive}
              micStream={micStreamRef.current}
              onToggleMic={() => void toggleMic()}
              onFocusCommand={() => {
                const input = document.querySelector<HTMLInputElement>('.command-input');
                input?.focus();
              }}
              onCancelTask={(id) => void handleCancelTask(id)}
              onNavigate={(id) => setNav(id)}
            />

            <TelemetryStrip health={state.health} />

            <div className="overview-grid">
              <ModelRoutingDiagram
                connected={state.connected}
                health={state.health}
                selectedModel={selectedModel}
                lastLatencyMs={lastLatencyMs}
              />
              <ActivityTimeline events={allEvents} />
            </div>

            <TelemetrySparkline cpuSamples={cpuSamples} ramSamples={ramSamples} />

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Recent tasks</h2>
                <span className="section-meta">{state.tasks.length} stored</span>
              </div>
              {state.tasks.length === 0 ? (
                <div className="empty-state">
                  No tasks executed yet. Submit a command below to trace CREATED &rarr; PLANNING
                  &rarr; WAITING_FOR_APPROVAL &rarr; RUNNING &rarr; VERIFYING &rarr; COMPLETED.
                </div>
              ) : (
                <div className="data-list">
                  {state.tasks.slice(0, 6).map((t) => (
                    <div key={t.id} className="data-row">
                      <div className="data-row-main">
                        <div className="data-row-title">{t.prompt}</div>
                        <div className="data-row-sub">
                          {t.intent} · {t.model_used ?? 'no model'} ·{' '}
                          {t.output ? t.output.slice(0, 120) : t.error ?? 'pending'}
                        </div>
                      </div>
                      <span className={`badge ${STATE_BADGE[t.state] ?? ''}`}>{t.state}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {nav === 'intelligence' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Intelligence</h1>
                <p className="view-subtitle">
                  Persistent multi-turn sessions, local RAG grounding, latency telemetry, and model routing.
                </p>
              </div>
              <span className={`badge ${state.health?.ollama_online ? 'ok' : 'warn'}`}>
                {state.health?.ollama_online ? `${selectedModel || 'Ollama'} ready` : 'Offline'}
              </span>
            </div>

            <ConversationPanel
              connected={state.connected}
              models={state.health?.models ?? []}
              selectedModel={selectedModel}
              conversations={conversations}
              activeConvId={activeConvId}
              messages={convMessages}
              sending={convSending}
              onSelectConv={(id) => setActiveConvId(id)}
              onNewConv={() => void handleNewConversation()}
              onDeleteConv={(id) => void handleDeleteConversation(id)}
              onSend={handleSendConvMessage}
              onStop={() => convAbortRef.current?.abort()}
              onSummarize={handleSummarizeConv}
              onSpeak={handleSpeak}
              speaking={jarvis.speaking}
              onStopSpeak={handleStopSpeak}
            />

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Model router registry</h2>
                <span className="section-meta">
                  {state.health?.ollama_online ? `Ollama: ${state.health.ollama_url}` : 'Ollama offline'}
                </span>
              </div>
              {!state.health?.models.length ? (
                <div className="empty-state">
                  No models reported. Ensure Ollama is running on <code>127.0.0.1:11434</code>.
                </div>
              ) : (
                <div className="data-list">
                  {state.health.models.map((m) => (
                    <div key={m.id} className="data-row">
                      <div className="data-row-main">
                        <div className="data-row-title">{m.id}</div>
                        <div className="data-row-sub">
                          {m.provider} · {m.size_gb != null ? `${m.size_gb.toFixed(2)} GB` : 'remote'} · {m.note}
                        </div>
                      </div>
                      <span className={`badge ${m.local ? 'ok' : 'cyan'}`}>
                        {m.local ? 'LOCAL' : 'CLOUD'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <ActivityTimeline events={allEvents} />
          </>
        )}

        {nav === 'voice' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Jarvis Voice &amp; Wake Word</h1>
                <p className="view-subtitle">
                  Opt-in hands-free &ldquo;Vince&rdquo; wake word, calm Jarvis-tuned voice synthesis, and local Windows SAPI fallback.
                </p>
              </div>
              <span className={`badge ${jarvis.wakeEnabled ? 'cyan' : voiceStatus?.whisper_available ? 'ok' : 'warn'}`}>
                {jarvis.wakeEnabled ? `WAKE: ${jarvis.wakePhase}` : 'WAKE STANDBY OFF'}
              </span>
            </div>

            <section className="section-block" style={{ borderColor: jarvis.wakeEnabled ? 'rgba(34,211,238,0.45)' : undefined }}>
              <div className="section-head">
                <h2 className="section-title">Hands-free Wake Word (&ldquo;Vince&rdquo;)</h2>
                <span className={`badge ${jarvis.wakePhase === 'LISTENING' ? 'cyan' : jarvis.wakeEnabled ? 'ok' : ''}`}>
                  {jarvis.wakePhase}
                </span>
              </div>
              <p className="section-meta" style={{ marginTop: 0, marginBottom: 12 }}>
                Explicit opt-in only — never listens silently. Say <strong>&ldquo;Vince, what is my CPU usage?&rdquo;</strong> or just <strong>&ldquo;Vince&rdquo;</strong> (chime + 8s window). Say <strong>&ldquo;Vince stop&rdquo;</strong> to interrupt playback.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn ${jarvis.wakeEnabled ? 'btn-danger' : 'btn-primary'}`}
                  onClick={jarvis.toggleWakeWord}
                >
                  {jarvis.wakeEnabled ? <MicOff size={14} /> : <Mic size={14} />}
                  {jarvis.wakeEnabled ? 'Disable "Vince" Wake Word' : 'Enable "Vince" Wake Word'}
                </button>
                <button type="button" className="btn" onClick={jarvis.playChime}>
                  Test Arc Chime
                </button>
                <select
                  className="model-select"
                  value={jarvis.sttModel}
                  onChange={(e) => jarvis.setSttModel(e.target.value as 'base.en' | 'small.en')}
                  aria-label="Whisper STT speed/accuracy model"
                >
                  <option value="base.en">Fast Live (base.en · ~0.76s)</option>
                  <option value="small.en">High Accuracy (small.en · ~2.5s)</option>
                </select>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={jarvis.proactiveEnabled}
                    onChange={(e) => jarvis.setProactiveEnabled(e.target.checked)}
                  />
                  Proactive spoken alerts
                </label>
              </div>
              {jarvis.lastHeard && (
                <div className="empty-state" style={{ marginTop: 12, color: 'var(--text-primary)' }}>
                  <div className="cell-label">
                    Last heard {jarvis.lastSttMs ? `· STT ${jarvis.lastSttMs}ms` : ''} {jarvis.lastConfidence ? `· ${(jarvis.lastConfidence * 100).toFixed(0)}% conf` : ''}
                  </div>
                  {jarvis.lastHeard}
                </div>
              )}
              {jarvis.error && (
                <div
                  className="empty-state"
                  style={{ marginTop: 12, borderColor: 'rgba(244,63,94,0.4)', color: 'var(--accent-rose)' }}
                >
                  {jarvis.error}
                </div>
              )}
            </section>

            <section className="section-block" style={{ borderColor: voiceprint.enabled ? 'rgba(16,185,129,0.45)' : 'rgba(34,211,238,0.4)' }}>
              <div className="section-head">
                <h2 className="section-title">Guided Initial Voice Calibration (Read Shown Words)</h2>
                <span className={`badge ${voiceprint.enabled ? 'ok' : calBusy ? 'cyan' : 'warn'}`}>
                  {voiceprint.enabled
                    ? `CALIBRATED · ${voiceprint.samples} sample(s)`
                    : calBusy
                      ? 'LISTENING NOW...'
                      : `STEP ${calStep + 1} / ${CAL_PHRASES.length}`}
                </span>
              </div>
              <p className="section-meta" style={{ marginTop: 0, marginBottom: 10 }}>
                Powered by <strong>OpenAI Whisper (<code>faster-whisper small.en</code>, INT8 offline neural STT)</strong> with noise-floor calibration and VAD — legacy Windows speech engine removed. Click below and clearly read the highlighted phrase aloud:
              </p>

              {/* Big highlighted prompt words to read aloud */}
              <div
                style={{
                  padding: '16px 18px',
                  borderRadius: 6,
                  border: '1px solid rgba(34, 211, 238, 0.45)',
                  background: 'rgba(34, 211, 238, 0.08)',
                  textAlign: 'center',
                  marginBottom: 12,
                }}
              >
                <div className="cell-label" style={{ marginBottom: 4 }}>
                  SAY THESE EXACT WORDS ({calStep + 1} of {CAL_PHRASES.length})
                </div>
                <div
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: 22,
                    fontWeight: 600,
                    color: 'var(--accent-cyan)',
                    letterSpacing: '0.01em',
                  }}
                >
                  &ldquo;{CAL_PHRASES[calStep]}&rdquo;
                </div>
              </div>

              {/* Live mic level meter while recording */}
              {voiceprint.enrolling && (
                <div style={{ marginBottom: 10 }}>
                  <div className="cell-label" style={{ marginBottom: 4 }}>
                    Live microphone level: {voiceprint.micLevel}% · Recording {Math.round(voiceprint.enrollProgress)}%
                  </div>
                  <div className="metric-bar-track" style={{ height: 8 }}>
                    <div
                      className="metric-bar-fill cyan"
                      style={{ width: `${Math.max(4, voiceprint.micLevel)}%`, transition: 'width 60ms linear' }}
                    />
                  </div>
                </div>
              )}

              {/* Instant word-recognition result */}
              {calResult && (
                <div
                  className="empty-state"
                  style={{
                    marginBottom: 12,
                    borderColor: calResult.matched ? 'rgba(16,185,129,0.5)' : 'rgba(244,63,94,0.45)',
                    color: calResult.matched ? '#6ee7b7' : '#fda4af',
                  }}
                >
                  {calResult.error ? (
                    <div>Error: {calResult.error}</div>
                  ) : (
                    <div>
                      <strong>{calResult.matched ? 'MATCHED!' : 'Try again — heard different words:'}</strong>{' '}
                      &ldquo;{calResult.heard}&rdquo; (confidence {(calResult.confidence * 100).toFixed(0)}%)
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!state.connected || calBusy || voiceprint.enrolling}
                  onClick={() => void handleRunCalibrationStep(CAL_PHRASES[calStep])}
                >
                  <Mic size={14} />
                  {calBusy ? 'Listening — Speak now...' : `Listen & Calibrate Step ${calStep + 1}/3`}
                </button>
                <div style={{ display: 'flex', gap: 4 }}>
                  {CAL_PHRASES.map((p, idx) => (
                    <button
                      key={p}
                      type="button"
                      className={`term-chip${calStep === idx ? ' active' : ''}`}
                      onClick={() => setCalStep(idx)}
                      style={calStep === idx ? { borderColor: 'var(--accent-cyan)', color: 'var(--accent-cyan)' } : undefined}
                    >
                      #{idx + 1}
                    </button>
                  ))}
                </div>
                {voiceprint.enrolled && (
                  <>
                    <button
                      type="button"
                      className={`btn ${voiceprint.enabled ? 'btn-danger' : ''}`}
                      onClick={() => voiceprint.setEnabled(!voiceprint.enabled)}
                    >
                      {voiceprint.enabled ? 'Disable Voice Lock' : 'Enable Voice Lock'}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={voiceprint.clearVoiceprint}
                    >
                      <Trash2 size={13} /> Clear
                    </button>
                  </>
                )}
              </div>
              {voiceprint.enrolled && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <span className="cell-label">Strictness threshold: {(voiceprint.threshold * 100).toFixed(0)}%</span>
                  <input
                    type="range"
                    min={0.7}
                    max={0.96}
                    step={0.01}
                    value={voiceprint.threshold}
                    onChange={(e) => voiceprint.setThreshold(Number(e.target.value))}
                    style={{ width: 160 }}
                  />
                  {voiceprint.lastScore != null && (
                    <span className={`badge ${voiceprint.lastDecision === 'ALLOW' ? 'ok' : 'err'}`}>
                      Last: {(voiceprint.lastScore * 100).toFixed(0)}% ({voiceprint.lastDecision})
                    </span>
                  )}
                </div>
              )}
              {voiceprint.enrollStatus && (
                <div className="section-meta">{voiceprint.enrollStatus}</div>
              )}
            </section>

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Freefall Voice Laptop Navigation</h2>
                <span className="badge cyan">ALLOWLISTED + GATED</span>
              </div>
              <div className="data-list">
                {[
                  ['Open apps', '"Vince, open VS Code" · Chrome · Edge · Notepad · Calculator · Settings · Task Manager · Spotify'],
                  ['Open folders', '"Vince, open Downloads" · Desktop · Documents · Pictures · Projects · VINCE folder'],
                  ['Volume & Media', '"Vince, volume up / down / mute / play / pause / next track"'],
                  ['Windows & Capture', '"Vince, show desktop" · "switch window" · "take screenshot" · "lock screen"'],
                  ['Web & Search', '"Vince, search web for Rust Tokio" · "open YouTube / GitHub / Gmail"'],
                  ['VINCE views', '"Vince, open Terminal / Memory / Research / Automation / System / Overview"'],
                  ['Protected actions', '"Shutdown / Restart / Delete / Admin" — always paused for manual click approval'],
                ].map(([title, desc]) => (
                  <div key={title} className="data-row">
                    <div className="data-row-main">
                      <div className="data-row-title">{title}</div>
                      <div className="data-row-sub">{desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Jarvis Voice Profile (TTS)</h2>
                <span className={`badge ${jarvis.speaking ? 'cyan' : 'ok'}`}>
                  {jarvis.speaking ? 'SPEAKING' : 'READY'}
                </span>
              </div>
              <div className="two-col" style={{ marginBottom: 10 }}>
                <div className="form-field">
                  <label className="cell-label" htmlFor="jv-engine">Synthesis engine</label>
                  <select
                    id="jv-engine"
                    className="form-input"
                    value={jarvis.engine}
                    onChange={(e) => jarvis.setEngine(e.target.value as 'auto' | 'sapi')}
                  >
                    <option value="auto">Auto (WebView2 Natural Voices + SAPI Fallback)</option>
                    <option value="sapi">Local Windows SAPI only (100% offline)</option>
                  </select>
                </div>
                <div className="form-field">
                  <label className="cell-label" htmlFor="jv-voice">Voice profile (Jarvis-tuned default)</label>
                  <select
                    id="jv-voice"
                    className="form-input"
                    value={jarvis.selectedVoiceName}
                    onChange={(e) => jarvis.setSelectedVoiceName(e.target.value)}
                  >
                    {jarvis.engine === 'sapi'
                      ? jarvis.sapiVoices.map((name) => (
                          <option key={name} value={name}>{name} (SAPI)</option>
                        ))
                      : jarvis.voices.map((v) => (
                          <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
                        ))}
                  </select>
                </div>
              </div>
              <div className="two-col" style={{ marginBottom: 12 }}>
                <label className="cell-label" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span>Pace: {jarvis.rate.toFixed(2)}x</span>
                  <input
                    type="range"
                    min={0.75}
                    max={1.3}
                    step={0.01}
                    value={jarvis.rate}
                    onChange={(e) => jarvis.setRate(Number(e.target.value))}
                    style={{ flex: 1 }}
                  />
                </label>
                <label className="cell-label" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span>Pitch: {jarvis.pitch.toFixed(2)}</span>
                  <input
                    type="range"
                    min={0.68}
                    max={1.15}
                    step={0.01}
                    value={jarvis.pitch}
                    onChange={(e) => jarvis.setPitch(Number(e.target.value))}
                    style={{ flex: 1 }}
                  />
                </label>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="form-input"
                  style={{ flex: 1, minWidth: 220 }}
                  value={ttsText}
                  onChange={(e) => setTtsText(e.target.value)}
                  placeholder="Enter text for VINCE to speak aloud..."
                />
                {jarvis.speaking ? (
                  <button type="button" className="btn btn-danger" onClick={handleStopSpeak}>
                    <VolumeX size={14} /> Stop playback
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!ttsText.trim()}
                    onClick={() => handleSpeak(ttsText)}
                  >
                    <Volume2 size={14} /> Speak (Jarvis)
                  </button>
                )}
              </div>
            </section>

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Push-to-talk capture &amp; waveform</h2>
                <span className={`badge ${micActive ? 'cyan' : ''}`}>
                  {micActive ? 'CAPTURING' : 'IDLE'}
                </span>
              </div>
              <VoiceWaveform active={micActive || jarvis.wakePhase === 'LISTENING'} stream={micStreamRef.current} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 12, alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn ${micActive ? 'btn-danger' : 'btn-primary'}`}
                  onClick={() => void toggleMic()}
                >
                  {micActive ? <MicOff size={14} /> : <Mic size={14} />}
                  {micActive ? 'Stop microphone' : 'Start push-to-talk'}
                </button>
                {transcript && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setCommandDraft(transcript)}
                  >
                    Send transcript to Command Bar
                  </button>
                )}
              </div>
              {transcript && (
                <div className="empty-state" style={{ marginTop: 12, color: 'var(--text-primary)' }}>
                  <div className="cell-label">Live transcript</div>
                  {transcript}
                </div>
              )}
              {voiceStatus && (
                <div className="section-meta" style={{ marginTop: 10 }}>
                  {voiceStatus.note}
                </div>
              )}
              {micError && (
                <div
                  className="empty-state"
                  style={{ marginTop: 12, borderColor: 'rgba(244,63,94,0.4)', color: 'var(--accent-rose)' }}
                >
                  {micError}
                </div>
              )}
            </section>

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Voice session history</h2>
                <span className="section-meta">{jarvis.history.length} turn(s)</span>
              </div>
              {jarvis.history.length === 0 ? (
                <div className="empty-state">Enable Wake Word above and say &ldquo;Vince, introduce yourself&rdquo; to see live voice turns here.</div>
              ) : (
                <div className="data-list">
                  {jarvis.history.map((h) => (
                    <div key={h.id} className="data-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                      <div className="data-row-sub">{h.timestamp} · {h.latencyMs}ms · Heard: &ldquo;{h.heard}&rdquo;</div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-primary)', marginTop: 4 }}>{h.reply}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {nav === 'research' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Research</h1>
                <p className="view-subtitle">
                  SSRF-safe public URL fetch or pasted text analysis with citation provenance.
                </p>
              </div>
              <span className={`badge ${state.health?.ollama_online ? 'ok' : 'warn'}`}>
                {state.health?.ollama_online ? 'LIVE' : 'OLLAMA OFFLINE'}
              </span>
            </div>

            <div className="two-col">
              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Analyze source</h2>
                  <span className="section-meta">Untrusted data fenced</span>
                </div>
                <form onSubmit={handleAnalyzeResearch}>
                  <div className="form-field">
                    <label className="cell-label" htmlFor="res-url">Public URL (optional, loopback/private blocked)</label>
                    <input
                      id="res-url"
                      className="form-input"
                      placeholder="https://example.com/article"
                      value={resUrl}
                      onChange={(e) => setResUrl(e.target.value)}
                      disabled={!state.connected || resBusy}
                    />
                  </div>
                  <div className="form-field">
                    <label className="cell-label" htmlFor="res-text">Or paste text excerpt</label>
                    <textarea
                      id="res-text"
                      className="form-textarea"
                      placeholder="Paste documentation or notes to analyze locally..."
                      value={resText}
                      onChange={(e) => setResText(e.target.value)}
                      disabled={!state.connected || resBusy}
                    />
                  </div>
                  <div className="form-field">
                    <label className="cell-label" htmlFor="res-q">Question</label>
                    <input
                      id="res-q"
                      className="form-input"
                      placeholder="Summarize key claims and list open questions"
                      value={resQuestion}
                      onChange={(e) => setResQuestion(e.target.value)}
                      disabled={!state.connected || resBusy}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!state.connected || resBusy || !resQuestion.trim() || (!resUrl.trim() && !resText.trim())}
                  >
                    {resBusy ? 'Analyzing...' : 'Run research analysis'}
                  </button>
                  {resErr && (
                    <div className="section-meta" style={{ marginTop: 8, color: 'var(--accent-rose)' }}>
                      {resErr}
                    </div>
                  )}
                </form>
              </section>

              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Saved reports</h2>
                  <span className="section-meta">{resReports.length} stored</span>
                </div>
                {resReports.length === 0 ? (
                  <div className="empty-state">No research reports recorded yet.</div>
                ) : (
                  <div className="data-list">
                    {resReports.map((r) => (
                      <div key={r.id} className="data-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                          <div className="data-row-title">{r.question}</div>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '3px 8px', fontSize: 11 }}
                            onClick={() => exportReportMarkdown(r)}
                          >
                            <Download size={12} /> Export .md
                          </button>
                        </div>
                        <div className="data-row-sub">
                          {r.source} · {r.excerpt_chars} chars · {r.model_used}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6, whiteSpace: 'pre-wrap' }}>
                          {r.summary}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Local multimodal analyzer (Image &amp; Docs)</h2>
                <span className="badge ok">OLLAMA VISION</span>
              </div>
              <form onSubmit={handleAnalyzeMultimodal} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <input
                  type="file"
                  accept="image/*,.txt,.md,.csv,.json,.rs,.py,.ts"
                  onChange={(e) => setMmFile(e.target.files?.[0] ?? null)}
                  style={{ fontSize: 12 }}
                  aria-label="Choose image or text document"
                />
                <input
                  className="form-input"
                  style={{ flex: 1, minWidth: 220 }}
                  value={mmPrompt}
                  onChange={(e) => setMmPrompt(e.target.value)}
                  placeholder="Ask about the attached image or document..."
                  disabled={!state.connected || mmBusy}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!state.connected || mmBusy || !mmFile || !mmPrompt.trim()}
                >
                  {mmBusy ? 'Analyzing...' : 'Analyze locally'}
                </button>
              </form>
              {mmErr && <div className="section-meta" style={{ marginTop: 8, color: 'var(--accent-rose)' }}>{mmErr}</div>}
              {mmOut && (
                <div className="empty-state" style={{ marginTop: 12, color: 'var(--text-primary)' }}>
                  <div className="data-row-sub" style={{ marginBottom: 4 }}>
                    {mmOut.filename} ({mmOut.kind}) · {mmOut.model_used}
                  </div>
                  <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{mmOut.output}</div>
                </div>
              )}
            </section>
          </>
        )}

        {nav === 'developer' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Developer, Terminal &amp; RAG Index</h1>
                <p className="view-subtitle">
                  Two-way inbuilt terminal (Normal &amp; Admin with UAC + Approval), allowlisted folders, and local chunk search.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!state.connected || indexing}
                onClick={() => void handleRunIndex()}
              >
                <Database size={13} />
                {indexing ? 'Indexing...' : 'Index authorized folders'}
              </button>
            </div>

            <VinceTerminal
              connected={state.connected}
              health={state.health}
              selectedModel={selectedModel}
              authorizedFolders={state.authorizedFolders}
              entries={terminalEntries}
              onRunShell={handleRunTerminal}
              onRefreshAll={refresh}
              onOpenApprovals={() => {
                if (window.innerWidth <= 900) {
                  setMobileContextOpen(true);
                } else {
                  setContextCollapsed(false);
                }
              }}
            />

            {devStatus && (
              <div className="notice-banner" style={{ borderColor: 'rgba(34,211,238,0.35)', background: 'var(--accent-cyan-dim)', color: 'var(--text-primary)' }}>
                <span>{devStatus}</span>
              </div>
            )}

            <div className="two-col">
              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Authorized folders</h2>
                  <span className="section-meta">{state.authorizedFolders.length} granted</span>
                </div>
                <form onSubmit={handleGrantFolder} style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                  <input
                    className="form-input"
                    style={{ flex: 1 }}
                    placeholder="C:\Users\prane\Downloads\Study"
                    value={folderInput}
                    onChange={(e) => setFolderInput(e.target.value)}
                    disabled={!state.connected}
                  />
                  <select
                    className="model-select"
                    value={folderAccess}
                    onChange={(e) => setFolderAccess(e.target.value as 'read' | 'read-write')}
                    aria-label="Folder access mode"
                  >
                    <option value="read">read</option>
                    <option value="read-write">read-write</option>
                  </select>
                  <button type="submit" className="btn" disabled={!state.connected || !folderInput.trim()}>
                    <FolderPlus size={13} /> Grant
                  </button>
                </form>

                {state.authorizedFolders.length === 0 ? (
                  <div className="empty-state">No folders authorized.</div>
                ) : (
                  <div className="data-list">
                    {state.authorizedFolders.map((f) => (
                      <div key={f.path} className="data-row">
                        <div className="data-row-main">
                          <div className="data-row-title">{f.path}</div>
                          <div className="data-row-sub">Granted {new Date(f.granted_at).toLocaleString()}</div>
                        </div>
                        <span className="badge cyan">{f.access}</span>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '3px 8px', fontSize: 11 }}
                          disabled={repoBusy}
                          onClick={() => void handleInspectRepo(f.path)}
                        >
                          <GitBranch size={12} /> Inspect
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon"
                          title="Revoke folder access"
                          aria-label={`Revoke ${f.path}`}
                          onClick={() => void handleRevokeFolder(f.path)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Search indexed chunks</h2>
                  <span className="section-meta">{ragHits.length} result{ragHits.length === 1 ? '' : 's'}</span>
                </div>
                <form onSubmit={handleSearchRag} style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                  <input
                    className="form-input"
                    style={{ flex: 1 }}
                    placeholder="Search code or notes (e.g. TaskState)"
                    value={ragQuery}
                    onChange={(e) => setRagQuery(e.target.value)}
                    disabled={!state.connected}
                  />
                  <button type="submit" className="btn" disabled={!state.connected}>
                    <Search size={13} /> Search
                  </button>
                </form>
                {ragHits.length === 0 ? (
                  <div className="empty-state">
                    Click &ldquo;Index authorized folders&rdquo; first, then search here to inspect provenance.
                  </div>
                ) : (
                  <div className="data-list">
                    {ragHits.map((c) => (
                      <div key={c.id} className="data-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                        <div className="data-row-sub">{c.source_path} (chunk #{c.chunk_index})</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                          {c.content.slice(0, 260)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {repoInfo && (
              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Repository inspection: {repoInfo.path}</h2>
                  <span className="badge cyan">
                    {repoInfo.git_branch ? `branch: ${repoInfo.git_branch}` : `${repoInfo.file_count} files`}
                  </span>
                </div>
                <div className="two-col">
                  <div>
                    <div className="cell-label" style={{ marginBottom: 4 }}>Top entries ({repoInfo.file_count} indexed-eligible files)</div>
                    <div className="data-row-sub" style={{ whiteSpace: 'pre-wrap' }}>
                      {repoInfo.top_entries.join('\n') || 'Empty directory'}
                    </div>
                  </div>
                  <div>
                    <div className="cell-label" style={{ marginBottom: 4 }}>Git status &amp; recent commits</div>
                    <div className="data-row-sub" style={{ whiteSpace: 'pre-wrap' }}>
                      {repoInfo.git_status ?? 'Not a git repository'}
                      {repoInfo.recent_commits.length > 0 ? `\n\n${repoInfo.recent_commits.join('\n')}` : ''}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </>
        )}

        {nav === 'learning' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Learning</h1>
                <p className="view-subtitle">
                  Local RAG-grounded concept explanations and 3-question quizzes.
                </p>
              </div>
              <span className={`badge ${state.health?.ollama_online ? 'ok' : 'warn'}`}>
                {state.health?.ollama_online ? 'LIVE' : 'OLLAMA OFFLINE'}
              </span>
            </div>

            <div className="two-col">
              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Start study session</h2>
                  <span className="section-meta">Local Ollama + authorized notes</span>
                </div>
                <form onSubmit={handleGenerateLearning}>
                  <div className="form-field">
                    <label className="cell-label" htmlFor="lrn-topic">Topic</label>
                    <input
                      id="lrn-topic"
                      className="form-input"
                      placeholder="e.g., Zener diode vs Avalanche diode"
                      value={quizTopic}
                      onChange={(e) => setQuizTopic(e.target.value)}
                      disabled={!state.connected || quizBusy}
                    />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div className="form-field">
                      <label className="cell-label" htmlFor="lrn-depth">Depth</label>
                      <select
                        id="lrn-depth"
                        className="form-input"
                        value={quizDepth}
                        onChange={(e) => setQuizDepth(e.target.value as 'beginner' | 'intermediate' | 'deep')}
                      >
                        <option value="beginner">beginner</option>
                        <option value="intermediate">intermediate</option>
                        <option value="deep">deep</option>
                      </select>
                    </div>
                    <div className="form-field">
                      <label className="cell-label" htmlFor="lrn-mode">Mode</label>
                      <select
                        id="lrn-mode"
                        className="form-input"
                        value={quizMode}
                        onChange={(e) => setQuizMode(e.target.value as 'explain' | 'quiz')}
                      >
                        <option value="explain">explain</option>
                        <option value="quiz">quiz (3 questions)</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!state.connected || quizBusy || !quizTopic.trim()}
                  >
                    {quizBusy ? 'Generating...' : quizMode === 'quiz' ? 'Generate quiz' : 'Explain topic'}
                  </button>
                  {quizErr && (
                    <div className="section-meta" style={{ marginTop: 8, color: 'var(--accent-rose)' }}>
                      {quizErr}
                    </div>
                  )}
                </form>
              </section>

              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Output</h2>
                  <span className="section-meta">{quizOut?.model_used ?? 'Waiting'}</span>
                </div>
                {!quizOut ? (
                  <div className="empty-state">
                    Submit a topic to generate a grounded explanation or quiz using your local model.
                  </div>
                ) : (
                  <div>
                    <div className="data-row-sub" style={{ marginBottom: 8 }}>
                      Sources used: {quizOut.sources_used.length > 0 ? quizOut.sources_used.join(', ') : 'none matched (general knowledge)'}
                    </div>
                    <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
                      {quizOut.content}
                    </div>
                  </div>
                )}
              </section>
            </div>
          </>
        )}

        {nav === 'memory' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Memory</h1>
                <p className="view-subtitle">
                  Local-first SQLite working, episodic, and semantic memory with version history.
                </p>
              </div>
            </div>

            <div className="two-col">
              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Store memory entry</h2>
                  <span className="section-meta">Secret-redacted</span>
                </div>
                <form onSubmit={handleCreateMemory}>
                  <div className="form-field">
                    <label className="cell-label" htmlFor="mem-kind">Memory kind</label>
                    <select
                      id="mem-kind"
                      className="form-input"
                      value={memKind}
                      onChange={(e) => setMemKind(e.target.value as MemoryItem['kind'])}
                    >
                      <option value="semantic">semantic</option>
                      <option value="episodic">episodic</option>
                      <option value="working">working</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="cell-label" htmlFor="mem-title">Title</label>
                    <input
                      id="mem-title"
                      className="form-input"
                      value={memTitle}
                      onChange={(e) => setMemTitle(e.target.value)}
                      placeholder="Concise reference title"
                      disabled={!state.connected}
                    />
                  </div>
                  <div className="form-field">
                    <label className="cell-label" htmlFor="mem-content">Content</label>
                    <textarea
                      id="mem-content"
                      className="form-textarea"
                      value={memContent}
                      onChange={(e) => setMemContent(e.target.value)}
                      placeholder="Fact, note, or preference (never store secrets or keys here)"
                      disabled={!state.connected}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!state.connected || !memTitle.trim() || !memContent.trim()}
                  >
                    Save memory
                  </button>
                  {memStatus && <div className="section-meta" style={{ marginTop: 8 }}>{memStatus}</div>}
                </form>
              </section>

              <section className="section-block">
                <div className="section-head">
                  <h2 className="section-title">Stored memories</h2>
                  <input
                    className="form-input"
                    style={{ width: 170, padding: '4px 8px', fontSize: 12 }}
                    placeholder="Search memory..."
                    value={memSearch}
                    onChange={(e) => setMemSearch(e.target.value)}
                    aria-label="Search stored memories"
                  />
                </div>
                {state.memories.length === 0 ? (
                  <div className="empty-state">No matching memory entries stored.</div>
                ) : (
                  <div className="data-list">
                    {state.memories.map((m) => (
                      <div key={m.id} className="data-row" style={{ alignItems: 'flex-start' }}>
                        <div className="data-row-main">
                          {editingMemId === m.id ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              <input
                                className="form-input"
                                value={editingTitle}
                                onChange={(e) => setEditingTitle(e.target.value)}
                              />
                              <textarea
                                className="form-textarea"
                                value={editingContent}
                                onChange={(e) => setEditingContent(e.target.value)}
                              />
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button type="button" className="btn btn-primary" onClick={() => void handleSaveEditMemory(m.id)}>
                                  <Check size={12} /> Save v{m.version + 1}
                                </button>
                                <button type="button" className="btn" onClick={() => setEditingMemId(null)}>
                                  <X size={12} /> Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="data-row-title">{m.title}</div>
                              <div className="data-row-sub">
                                {m.kind} · v{m.version} · {m.source}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                                {m.content}
                              </div>
                            </>
                          )}
                        </div>
                        {editingMemId !== m.id && (
                          <div style={{ display: 'flex', gap: 2 }}>
                            <button
                              type="button"
                              className="btn btn-icon"
                              title="Edit memory entry"
                              aria-label={`Edit ${m.title}`}
                              onClick={() => {
                                setEditingMemId(m.id);
                                setEditingTitle(m.title);
                                setEditingContent(m.content);
                              }}
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-icon"
                              title="Delete memory entry"
                              aria-label={`Delete ${m.title}`}
                              onClick={() => void handleDeleteMemory(m.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}

        {nav === 'automation' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Master Automation Studio &amp; n8n Gateway</h1>
                <p className="view-subtitle">
                  12-family workflow registry, 15-stage lifecycle, atomic artifact persistence, circuit breaker, and approval gates.
                </p>
              </div>
            </div>

            <AutomationStudio
              connected={state.connected}
              selectedModel={selectedModel}
              onRefreshParent={refresh}
            />

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Safe local tools</h2>
                <span className="section-meta">{tools.length} registered</span>
              </div>
              <div className="data-list">
                {tools.map((tool) => (
                  <div key={tool.id} className="data-row">
                    <div className="data-row-main">
                      <div className="data-row-title">{tool.name}</div>
                      <div className="data-row-sub">
                        {tool.id} · {tool.scope} · {tool.description}
                      </div>
                    </div>
                    <span className={`badge ${tool.requires_approval ? 'warn' : 'ok'}`}>
                      {tool.requires_approval ? 'APPROVAL GATE' : 'SAFE'}
                    </span>
                    <button
                      type="button"
                      className={`btn ${tool.requires_approval ? '' : 'btn-primary'}`}
                      disabled={!state.connected || toolBusyId === tool.id}
                      onClick={() => void handleRunTool(tool.id)}
                    >
                      <Play size={12} /> {toolBusyId === tool.id ? 'Running...' : 'Run'}
                    </button>
                  </div>
                ))}
              </div>
              {lastToolResult && (
                <div className="empty-state" style={{ marginTop: 12, color: 'var(--text-primary)' }}>
                  <div className="data-row-sub" style={{ marginBottom: 6 }}>
                    Last tool result: {lastToolResult.tool_id} [{lastToolResult.status}]
                  </div>
                  <pre style={{ margin: 0, fontFamily: 'var(--font-mono)', fontSize: 11, whiteSpace: 'pre-wrap' }}>
                    {lastToolResult.output}
                  </pre>
                </div>
              )}
            </section>

            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Audit log</h2>
                <span className="section-meta">{state.auditLogs.length} entries</span>
              </div>
              {state.auditLogs.length === 0 ? (
                <div className="empty-state">No security or tool audit events recorded yet.</div>
              ) : (
                <div className="data-list">
                  {state.auditLogs.slice(0, 25).map((log) => (
                    <div key={log.id} className="data-row">
                      <div className="data-row-main">
                        <div className="data-row-title">{log.action}</div>
                        <div className="data-row-sub">
                          {log.target} · {log.actor} · {new Date(log.timestamp).toLocaleTimeString()}
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          log.decision === 'APPROVED' || log.decision === 'ALLOWED'
                            ? 'ok'
                            : 'err'
                        }`}
                      >
                        {log.decision}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {nav === 'system' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">System health</h1>
                <p className="view-subtitle">Real-time host telemetry, database status, and model availability.</p>
              </div>
            </div>
            <TelemetryStrip health={state.health} />
            <TelemetrySparkline cpuSamples={cpuSamples} ramSamples={ramSamples} />
            <section className="section-block">
              <div className="section-head">
                <h2 className="section-title">Diagnostics</h2>
                <span className="section-meta">
                  {state.health ? `Uptime: ${state.health.uptime_secs}s` : 'Disconnected'}
                </span>
              </div>
              <div className="data-list">
                <div className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">Rust core API</div>
                    <div className="data-row-sub">http://127.0.0.1:8787</div>
                  </div>
                  <span className={`badge ${state.connected ? 'ok' : 'err'}`}>
                    {state.connected ? 'ONLINE' : 'OFFLINE'}
                  </span>
                </div>
                <div className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">SQLite persistence</div>
                    <div className="data-row-sub">Local-first operational &amp; RAG store</div>
                  </div>
                  <span className={`badge ${state.health?.database_ok ? 'ok' : 'err'}`}>
                    {state.health?.database_ok ? 'OK' : 'UNAVAILABLE'}
                  </span>
                </div>
                <div className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">Ollama inference daemon</div>
                    <div className="data-row-sub">{state.health?.ollama_url ?? 'http://127.0.0.1:11434'}</div>
                  </div>
                  <span className={`badge ${state.health?.ollama_online ? 'ok' : 'warn'}`}>
                    {state.health?.ollama_online ? 'ONLINE' : 'OFFLINE'}
                  </span>
                </div>
              </div>
            </section>
          </>
        )}

        {nav === 'settings' && (
          <>
            <div className="view-header">
              <div>
                <h1 className="view-title">Settings &amp; Security Policy</h1>
                <p className="view-subtitle">Mandatory access boundaries and hybrid cloud status.</p>
              </div>
            </div>
            <section className="section-block">
              <div className="data-list">
                <div className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">File &amp; folder access model</div>
                    <div className="data-row-sub">Explicit allowlist only — root drives &amp; system dirs blocked</div>
                  </div>
                  <span className="badge ok">ENFORCED</span>
                </div>
                <div className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">SSRF protection on Research fetches</div>
                    <div className="data-row-sub">Blocks localhost, RFC1918 private IPs &amp; cloud metadata endpoints</div>
                  </div>
                  <span className="badge ok">ENFORCED</span>
                </div>
                <div className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">External data transmission</div>
                    <div className="data-row-sub">100% local-only mode ($0 cost; Ollama only)</div>
                  </div>
                  <span className="badge ok">ENFORCED</span>
                </div>
                <div className="data-row">
                  <div className="data-row-main">
                    <div className="data-row-title">AWS Educate / Cloud deployment</div>
                    <div className="data-row-sub">~$140 credits reported — unverified; zero resources provisioned</div>
                  </div>
                  <span className="badge warn">NOT CONNECTED</span>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      <ContextPanel
        tasks={state.tasks}
        approvals={state.approvals}
        capabilities={state.health?.capabilities ?? []}
        memories={state.memories}
        onDecideApproval={(id, approved) => void handleDecideApproval(id, approved)}
        onCancelTask={(id) => void handleCancelTask(id)}
      />

      <CommandBar
        connected={state.connected}
        models={state.health?.models ?? []}
        selectedModel={selectedModel}
        onSelectModel={setSelectedModel}
        onSubmit={handleSubmitTask}
        hasRunningTask={Boolean(activeTask)}
        onCancelLatest={() => activeTask && void handleCancelTask(activeTask.id)}
        onVoiceClick={() => setNav('voice')}
        draftText={commandDraft}
        onDraftConsumed={() => setCommandDraft('')}
      />
    </div>
  );
}
