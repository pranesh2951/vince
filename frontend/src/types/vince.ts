export type NavId =
  | 'overview'
  | 'intelligence'
  | 'voice'
  | 'research'
  | 'developer'
  | 'learning'
  | 'memory'
  | 'automation'
  | 'system'
  | 'settings';

export type TaskState =
  | 'CREATED'
  | 'PLANNING'
  | 'WAITING_FOR_APPROVAL'
  | 'RUNNING'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type CapabilityStatus =
  | 'ONLINE'
  | 'DEGRADED'
  | 'OFFLINE'
  | 'NOT_IMPLEMENTED';

export interface CapabilityInfo {
  id: string;
  name: string;
  status: CapabilityStatus;
  detail: string;
}

export interface TimelineEvent {
  id: string;
  task_id: string;
  timestamp: string;
  stage: string;
  summary: string;
  level: 'info' | 'warn' | 'error' | 'ok';
}

export interface ApprovalItem {
  id: string;
  task_id: string;
  action: string;
  scope: string;
  reason: string;
  risk: 'low' | 'medium' | 'high';
  created_at: string;
  status: 'PENDING' | 'APPROVED' | 'DENIED';
}

export interface TaskRecord {
  id: string;
  user_id: string;
  prompt: string;
  intent: string;
  model_used: string | null;
  state: TaskState;
  output: string | null;
  error: string | null;
  requires_approval: boolean;
  permission_scope: string;
  created_at: string;
  updated_at: string;
  events: TimelineEvent[];
}

export interface ModelInfo {
  id: string;
  provider: string;
  size_gb: number | null;
  local: boolean;
  available: boolean;
  note: string;
}

export interface MemoryItem {
  id: string;
  kind: 'working' | 'episodic' | 'semantic';
  title: string;
  content: string;
  source: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface AuthorizedFolder {
  path: string;
  access: 'read' | 'read-write';
  granted_at: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  decision: 'ALLOWED' | 'APPROVED' | 'DENIED' | 'BLOCKED';
}

export interface SystemHealth {
  backend_version: string;
  database_ok: boolean;
  ollama_online: boolean;
  ollama_url: string;
  cpu_usage_pct: number | null;
  ram_used_mb: number | null;
  ram_total_mb: number | null;
  disk_free_gb: number | null;
  disk_total_gb: number | null;
  uptime_secs: number;
  active_tasks: number;
  pending_approvals: number;
  models: ModelInfo[];
  capabilities: CapabilityInfo[];
}

export interface DashboardState {
  connected: boolean;
  lastError: string | null;
  health: SystemHealth | null;
  tasks: TaskRecord[];
  approvals: ApprovalItem[];
  memories: MemoryItem[];
  authorizedFolders: AuthorizedFolder[];
  auditLogs: AuditEntry[];
}

export interface IndexedChunk {
  id: string;
  source_path: string;
  chunk_index: number;
  content: string;
  sha256: string;
  indexed_at: string;
}

export interface IndexResult {
  files_scanned: number;
  files_indexed: number;
  chunks_stored: number;
  skipped_sensitive: number;
}

export interface ToolInfo {
  id: string;
  name: string;
  description: string;
  scope: string;
  requires_approval: boolean;
  risk: string;
}

export interface ToolResult {
  tool_id: string;
  status: string;
  output: string;
  task_id: string | null;
}

export interface QuizResponse {
  topic: string;
  model_used: string;
  sources_used: string[];
  content: string;
}

export interface ResearchReport {
  id: string;
  source: string;
  question: string;
  excerpt_chars: number;
  summary: string;
  model_used: string;
  created_at: string;
}

export interface VoiceStatus {
  whisper_available: boolean;
  piper_available: boolean;
  browser_ptt_supported: boolean;
  note: string;
}

export interface MultimodalResponse {
  filename: string;
  kind: string;
  model_used: string;
  extracted_chars: number;
  output: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  model: string;
  summary: string | null;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  model_used: string | null;
  latency_ms: number | null;
  sources: string[];
  created_at: string;
}

export interface DevInspectResponse {
  path: string;
  file_count: number;
  top_entries: string[];
  git_branch: string | null;
  git_status: string | null;
  recent_commits: string[];
}

export interface TerminalEntry {
  id: string;
  command: string;
  cwd: string;
  mode: 'normal' | 'admin';
  status: 'COMPLETED' | 'WAITING_FOR_APPROVAL' | 'FAILED' | 'CANCELLED';
  stdout: string;
  stderr: string;
  exit_code: number | null;
  duration_ms: number;
  task_id: string | null;
  shell?: string | null;
  session_id?: string | null;
  created_at: string;
}

export interface AuraEvent {
  id: string;
  event_type: string;
  source: string;
  summary: string;
  task_id: string | null;
  capability: string | null;
  level: 'info' | 'ok' | 'warn' | 'error';
  timestamp: string;
}

export type AuraStateName =
  | 'IDLE'
  | 'LISTENING'
  | 'THINKING'
  | 'RESEARCHING'
  | 'DEVELOPING'
  | 'LEARNING'
  | 'SPEAKING'
  | 'MULTI_AGENT'
  | 'MONITORING'
  | 'ATTENTION'
  | 'ERROR';

export interface ShellInfo {
  id: string;
  name: string;
  path: string;
  kind: 'pwsh' | 'powershell' | 'cmd' | 'wsl' | string;
  available: boolean;
  distro: string | null;
}

export interface TerminalProcessInfo {
  id: string;
  session_id: string;
  shell: string;
  command: string;
  cwd: string;
  mode: string;
  pid: number | null;
  status: string;
  started_at: string;
  elapsed_ms: number;
}

export interface VclResponse {
  command: string;
  kind: 'text' | 'table' | 'json' | 'suggestion' | 'error';
  output: string;
  data: unknown;
  suggested_command: string | null;
  requires_approval: boolean;
  duration_ms: number;
}

export interface AiCommandSuggestion {
  prompt: string;
  command: string;
  explanation: string;
  risk: 'low' | 'medium' | 'high';
  requires_approval: boolean;
  model_used: string;
}

export interface ProjectInfo {
  path: string;
  project_type: string;
  package_manager: string | null;
  manifest_files: string[];
  build_command: string | null;
  test_command: string | null;
  file_count: number;
  git_branch: string | null;
  git_status: string | null;
  recent_commits: string[];
}

export interface VclAlias {
  name: string;
  expansion: string;
  created_at: string;
}

export interface PipelineInfo {
  id: string;
  name: string;
  description: string;
  steps: string[];
  requires_approval: boolean;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  version: string;
  execution_path: 'fast' | 'n8n' | string;
  trigger_type: string;
  input_schema_json: string;
  output_schema_json: string;
  required_permission: string;
  requires_approval: boolean;
  timeout_secs: number;
  max_retries: number;
  idempotent: boolean;
  enabled: boolean;
  tested: boolean;
  archived: boolean;
  endpoint_or_handler: string;
  n8n_template_json: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkflowExecution {
  id: string;
  workflow_id: string;
  workflow_version: string;
  request_text: string;
  normalized_task: string;
  idempotency_key: string | null;
  path_used: string;
  stage: string;
  status: string;
  input_json: string;
  output_json: string | null;
  validation_ok: boolean;
  validation_note: string | null;
  artifact_id: string | null;
  persistence_ok: boolean;
  persistence_error: string | null;
  retry_count: number;
  duration_ms: number;
  error_class: string | null;
  error_message: string | null;
  approval_id: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface AutomationArtifact {
  id: string;
  execution_id: string;
  workflow_id: string;
  title: string;
  content_type: string;
  file_path: string;
  sha256: string;
  size_bytes: number;
  version: number;
  preview: string;
  created_at: string;
}

export interface AutomationOverview {
  analytics: {
    total_workflows: number;
    active_workflows: number;
    total_executions: number;
    completed_executions: number;
    failed_executions: number;
    cancelled_executions: number;
    pending_approvals: number;
    total_artifacts: number;
    avg_duration_ms: number;
    p95_duration_ms: number;
  };
  circuit_breaker: {
    state: string;
    consecutive_failures: number;
    last_error: string | null;
    retry_after_secs: number;
  };
  n8n: {
    webhook_url: string;
    configured: boolean;
    last_status: string;
    secret_env_configured: boolean;
  };
  artifacts_dir: string;
}
