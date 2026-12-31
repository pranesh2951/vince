import type {
  AiCommandSuggestion,
  ApprovalItem,
  AuditEntry,
  AuthorizedFolder,
  AutomationArtifact,
  AutomationOverview,
  ChatMessage,
  ConversationSummary,
  DevInspectResponse,
  IndexedChunk,
  IndexResult,
  MemoryItem,
  MultimodalResponse,
  PipelineInfo,
  ProjectInfo,
  QuizResponse,
  ResearchReport,
  ShellInfo,
  SystemHealth,
  TaskRecord,
  TerminalEntry,
  TerminalProcessInfo,
  ToolInfo,
  ToolResult,
  VclAlias,
  VclResponse,
  VoiceStatus,
  WorkflowDefinition,
  WorkflowExecution,
} from '../types/vince';

// Inside native Tauri 2 desktop app, talk directly to embedded loopback vince-core.
export const API_BASE =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
    ? 'http://127.0.0.1:8787'
    : '';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Vince-Request': '1',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const vinceApi = {
  getHealth: () => request<SystemHealth>('/api/health'),
  listTasks: () => request<TaskRecord[]>('/api/tasks'),
  submitTask: (prompt: string, model?: string | null, attachment_names?: string[]) =>
    request<TaskRecord>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ prompt, model: model ?? null, attachment_names: attachment_names ?? [] }),
    }),
  cancelTask: (taskId: string) =>
    request<TaskRecord>(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST',
    }),
  listApprovals: () => request<ApprovalItem[]>('/api/approvals'),
  decideApproval: (approvalId: string, approved: boolean) =>
    request<ApprovalItem>(`/api/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    }),
  listMemories: (query?: string) =>
    request<MemoryItem[]>(`/api/memory${query ? `?q=${encodeURIComponent(query)}` : ''}`),
  createMemory: (payload: { kind: MemoryItem['kind']; title: string; content: string; source: string }) =>
    request<MemoryItem>('/api/memory', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMemory: (id: string, payload: { title?: string; content?: string }) =>
    request<MemoryItem>(`/api/memory/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteMemory: (id: string) =>
    request<{ deleted: boolean }>(`/api/memory/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  indexAuthorizedFolders: () =>
    request<IndexResult>('/api/memory/index', { method: 'POST' }),
  searchIndexed: (query: string) =>
    request<IndexedChunk[]>(`/api/memory/search?q=${encodeURIComponent(query)}`),
  listAuthorizedFolders: () => request<AuthorizedFolder[]>('/api/security/folders'),
  grantFolder: (path: string, access: 'read' | 'read-write') =>
    request<AuthorizedFolder[]>('/api/security/folders', {
      method: 'POST',
      body: JSON.stringify({ path, access }),
    }),
  revokeFolder: (path: string) =>
    request<{ revoked: boolean }>('/api/security/folders', {
      method: 'DELETE',
      body: JSON.stringify({ path }),
    }),
  listAuditLogs: () => request<AuditEntry[]>('/api/security/audit'),
  listTools: () => request<ToolInfo[]>('/api/tools'),
  runTool: (id: string) =>
    request<ToolResult>(`/api/tools/${encodeURIComponent(id)}/run`, { method: 'POST' }),
  generateLearning: (payload: {
    topic: string;
    depth: 'beginner' | 'intermediate' | 'deep';
    mode: 'explain' | 'quiz';
    model?: string | null;
  }) =>
    request<QuizResponse>('/api/learning/quiz', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listResearchReports: () => request<ResearchReport[]>('/api/research/reports'),
  analyzeResearch: (payload: {
    url?: string;
    text?: string;
    question: string;
    model?: string | null;
  }) =>
    request<ResearchReport>('/api/research/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getVoiceStatus: () => request<VoiceStatus>('/api/voice/status'),
  listSapiVoices: () => request<{ voices: string[] }>('/api/voice/voices'),
  speakSapi: (text: string, voice?: string, rate?: number) =>
    request<{ spoken: boolean }>('/api/voice/speak', {
      method: 'POST',
      body: JSON.stringify({ text, voice: voice || null, rate: rate ?? -1 }),
    }),
  listVoiceActions: () => request<{ examples: string[] }>('/api/voice/actions'),
  runVoiceAction: (utterance: string) =>
    request<{
      handled: boolean;
      action: string;
      reply: string;
      requires_approval: boolean;
      scope: string;
    }>('/api/voice/action', {
      method: 'POST',
      body: JSON.stringify({ utterance }),
    }),
  startVoiceListener: (model: 'base.en' | 'small.en' = 'base.en') =>
    request<{ running: boolean; model: string; recognizer: string; last_heard: string; last_confidence: number; last_stt_ms: number; mic_level: number }>(
      '/api/voice/listen/start',
      { method: 'POST', body: JSON.stringify({ model }) },
    ),
  stopVoiceListener: () =>
    request<{ stopped: boolean }>('/api/voice/listen/stop', { method: 'POST' }),
  getVoiceListenerStatus: () =>
    request<{ running: boolean; model: string; recognizer: string; last_heard: string; last_confidence: number; last_stt_ms: number; mic_level: number }>(
      '/api/voice/listen/status',
    ),
  calibrateListen: (phrase: string, timeout_secs = 8, model: 'base.en' | 'small.en' = 'base.en') =>
    request<{
      target_phrase: string;
      heard: string;
      confidence: number;
      stt_ms: number;
      matched: boolean;
      error: string | null;
    }>('/api/voice/calibrate/listen', {
      method: 'POST',
      body: JSON.stringify({ phrase, timeout_secs, model }),
    }),
  fastVoiceReply: (payload: {
    text: string;
    model?: string | null;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  }) =>
    request<{ reply: string; model_used: string; latency_ms: number }>('/api/voice/fast-reply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  analyzeMultimodal: (payload: {
    filename: string;
    mime_type: string;
    data_base64: string;
    prompt: string;
    model?: string | null;
  }) =>
    request<MultimodalResponse>('/api/multimodal/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listConversations: () => request<ConversationSummary[]>('/api/conversations'),
  createConversation: (payload: { title?: string; model?: string | null }) =>
    request<ConversationSummary>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteConversation: (id: string) =>
    request<{ deleted: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  listConvMessages: (id: string) =>
    request<ChatMessage[]>(`/api/conversations/${encodeURIComponent(id)}/messages`),
  sendConvMessage: (
    id: string,
    payload: { content: string; model?: string | null },
    signal?: AbortSignal,
  ) =>
    request<{ user_message: ChatMessage; assistant_message: ChatMessage }>(
      `/api/conversations/${encodeURIComponent(id)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      },
    ),
  summarizeConversation: (id: string) =>
    request<{ summary: string; model_used: string }>(
      `/api/conversations/${encodeURIComponent(id)}/summarize`,
      { method: 'POST' },
    ),
  inspectRepo: (path: string) =>
    request<DevInspectResponse>('/api/developer/inspect', {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  detectProject: (path: string) =>
    request<ProjectInfo>('/api/developer/detect', {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  runTerminal: (payload: {
    command: string;
    cwd?: string | null;
    elevated: boolean;
    shell?: string | null;
    session_id?: string | null;
    timeout_secs?: number | null;
  }) =>
    request<TerminalEntry>('/api/terminal/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listTerminalHistory: () => request<TerminalEntry[]>('/api/terminal/history'),
  listShells: () => request<ShellInfo[]>('/api/terminal/shells'),
  listTerminalProcesses: () => request<TerminalProcessInfo[]>('/api/terminal/processes'),
  killTerminalProcess: (id: string) =>
    request<{ killed: boolean }>(`/api/terminal/processes/${encodeURIComponent(id)}/kill`, {
      method: 'POST',
    }),
  suggestTerminalCommand: (payload: {
    prompt: string;
    cwd?: string | null;
    shell?: string | null;
    last_error?: string | null;
    model?: string | null;
  }) =>
    request<AiCommandSuggestion>('/api/terminal/ai-suggest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  executeVcl: (payload: { input: string; cwd?: string | null; model?: string | null }) =>
    request<VclResponse>('/api/vcl/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listVclAliases: () => request<VclAlias[]>('/api/vcl/aliases'),
  saveVclAlias: (name: string, expansion: string) =>
    request<VclAlias>('/api/vcl/aliases', {
      method: 'POST',
      body: JSON.stringify({ name, expansion }),
    }),
  deleteVclAlias: (name: string) =>
    request<{ deleted: boolean }>(`/api/vcl/aliases/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }),
  listVclPipelines: () => request<PipelineInfo[]>('/api/vcl/pipelines'),
  getBrainConfig: () =>
    request<{
      mode: 'local' | 'api';
      api_base_url: string;
      api_model: string;
      api_key_configured: boolean;
      api_key_masked: string;
    }>('/api/brain/config'),
  updateBrainConfig: (payload: {
    mode: 'local' | 'api';
    api_base_url?: string;
    api_model?: string;
    api_key?: string;
    clear_key?: boolean;
  }) =>
    request<{
      mode: 'local' | 'api';
      api_base_url: string;
      api_model: string;
      api_key_configured: boolean;
      api_key_masked: string;
    }>('/api/brain/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  askBrain: (prompt: string, model?: string | null) =>
    request<{ reply: string; model_used: string }>('/api/brain/ask', {
      method: 'POST',
      body: JSON.stringify({ prompt, model: model ?? null }),
    }),
  suggestEmotion: (text: string, model?: string | null) =>
    request<{
      mood: string;
      tone: string;
      empathy_note: string;
      suggestion: string;
      prompt_starter: string;
      source: string;
    }>('/api/emotion/suggest', {
      method: 'POST',
      body: JSON.stringify({ text, model: model ?? null }),
    }),
  getN8nConfig: () => request<{ webhook_url: string; last_status: string }>('/api/automation/n8n/config'),
  saveN8nConfig: (webhook_url: string) =>
    request<{ webhook_url: string; last_status: string }>('/api/automation/n8n/config', {
      method: 'POST',
      body: JSON.stringify({ webhook_url }),
    }),
  triggerN8n: (workflow_name: string, payload?: Record<string, unknown>) =>
    request<{ status: string; task_id: string; workflow: string }>('/api/automation/n8n/trigger', {
      method: 'POST',
      body: JSON.stringify({ workflow_name, payload: payload ?? {} }),
    }),
  pingN8n: () =>
    request<{ reachable: boolean; checked_url?: string; status?: string; circuit_breaker: AutomationOverview['circuit_breaker'] }>(
      '/api/automation/n8n/ping',
      { method: 'POST' },
    ),
  getAutomationOverview: () => request<AutomationOverview>('/api/automation/overview'),
  listWorkflows: () => request<WorkflowDefinition[]>('/api/automation/workflows'),
  saveWorkflow: (payload: Partial<WorkflowDefinition> & { id: string; name: string; description: string; category: string }) =>
    request<WorkflowDefinition>('/api/automation/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  toggleWorkflow: (id: string, enabled: boolean) =>
    request<{ id: string; enabled: boolean }>(`/api/automation/workflows/${encodeURIComponent(id)}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  testWorkflow: (id: string) =>
    request<WorkflowExecution>(`/api/automation/workflows/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),
  archiveWorkflow: (id: string) =>
    request<{ id: string; archived: boolean }>(`/api/automation/workflows/${encodeURIComponent(id)}/archive`, {
      method: 'POST',
    }),
  executeWorkflow: (payload: {
    workflow_id?: string;
    intent_prompt?: string;
    input?: Record<string, unknown>;
    idempotency_key?: string;
    model?: string | null;
  }) =>
    request<{ duplicate_prevented: boolean; execution: WorkflowExecution }>('/api/automation/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listExecutions: () => request<WorkflowExecution[]>('/api/automation/executions'),
  cancelExecution: (id: string) =>
    request<{ cancelled: boolean; execution: WorkflowExecution }>(`/api/automation/executions/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    }),
  retryExecution: (id: string) =>
    request<WorkflowExecution>(`/api/automation/executions/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    }),
  listArtifacts: () => request<AutomationArtifact[]>('/api/automation/artifacts'),
  getArtifact: (id: string) =>
    request<{ artifact: AutomationArtifact; content: string | null }>(`/api/automation/artifacts/${encodeURIComponent(id)}`),
};
