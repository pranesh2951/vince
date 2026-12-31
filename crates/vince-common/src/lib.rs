use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TaskState {
    Created,
    Planning,
    WaitingForApproval,
    Running,
    Verifying,
    Completed,
    Failed,
    Cancelled,
}

impl TaskState {
    pub fn as_str(&self) -> &'static str {
        match self {
            TaskState::Created => "CREATED",
            TaskState::Planning => "PLANNING",
            TaskState::WaitingForApproval => "WAITING_FOR_APPROVAL",
            TaskState::Running => "RUNNING",
            TaskState::Verifying => "VERIFYING",
            TaskState::Completed => "COMPLETED",
            TaskState::Failed => "FAILED",
            TaskState::Cancelled => "CANCELLED",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "CREATED" => TaskState::Created,
            "PLANNING" => TaskState::Planning,
            "WAITING_FOR_APPROVAL" => TaskState::WaitingForApproval,
            "RUNNING" => TaskState::Running,
            "VERIFYING" => TaskState::Verifying,
            "COMPLETED" => TaskState::Completed,
            "FAILED" => TaskState::Failed,
            "CANCELLED" => TaskState::Cancelled,
            _ => TaskState::Failed,
        }
    }

    /// Enforces VINCE's explicit task lifecycle state machine.
    pub fn can_transition_to(&self, next: TaskState) -> bool {
        use TaskState::*;
        matches!(
            (self, next),
            (Created, Planning)
                | (Created, Cancelled)
                | (Planning, WaitingForApproval)
                | (Planning, Running)
                | (Planning, Failed)
                | (Planning, Cancelled)
                | (WaitingForApproval, Running)
                | (WaitingForApproval, Cancelled)
                | (WaitingForApproval, Failed)
                | (Running, Verifying)
                | (Running, Failed)
                | (Running, Cancelled)
                | (Verifying, Completed)
                | (Verifying, Failed)
                | (Verifying, Cancelled)
        )
    }

    pub fn is_terminal(&self) -> bool {
        matches!(
            self,
            TaskState::Completed | TaskState::Failed | TaskState::Cancelled
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CapabilityStatus {
    Online,
    Degraded,
    Offline,
    NotImplemented,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityInfo {
    pub id: String,
    pub name: String,
    pub status: CapabilityStatus,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimelineEvent {
    pub id: String,
    pub task_id: String,
    pub timestamp: DateTime<Utc>,
    pub stage: String,
    pub summary: String,
    pub level: String, // info | warn | error | ok
}

impl TimelineEvent {
    pub fn new(task_id: impl Into<String>, stage: impl Into<String>, summary: impl Into<String>, level: &str) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            task_id: task_id.into(),
            timestamp: Utc::now(),
            stage: stage.into(),
            summary: summary.into(),
            level: level.to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApprovalItem {
    pub id: String,
    pub task_id: String,
    pub action: String,
    pub scope: String,
    pub reason: String,
    pub risk: String, // low | medium | high
    pub created_at: DateTime<Utc>,
    pub status: String, // PENDING | APPROVED | DENIED
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskRecord {
    pub id: String,
    pub user_id: String,
    pub prompt: String,
    pub intent: String,
    pub model_used: Option<String>,
    pub state: TaskState,
    pub output: Option<String>,
    pub error: Option<String>,
    pub requires_approval: bool,
    pub permission_scope: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub events: Vec<TimelineEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub id: String,
    pub provider: String,
    pub size_gb: Option<f64>,
    pub local: bool,
    pub available: bool,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryItem {
    pub id: String,
    pub kind: String, // working | episodic | semantic
    pub title: String,
    pub content: String,
    pub source: String,
    pub version: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthorizedFolder {
    pub path: String,
    pub access: String, // read | read-write
    pub granted_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEntry {
    pub id: String,
    pub timestamp: DateTime<Utc>,
    pub actor: String,
    pub action: String,
    pub target: String,
    pub decision: String, // ALLOWED | APPROVED | DENIED | BLOCKED
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemHealth {
    pub backend_version: String,
    pub database_ok: bool,
    pub ollama_online: bool,
    pub ollama_url: String,
    pub cpu_usage_pct: Option<f32>,
    pub ram_used_mb: Option<u64>,
    pub ram_total_mb: Option<u64>,
    pub disk_free_gb: Option<f64>,
    pub disk_total_gb: Option<f64>,
    pub uptime_secs: u64,
    pub active_tasks: usize,
    pub pending_approvals: usize,
    pub models: Vec<ModelInfo>,
    pub capabilities: Vec<CapabilityInfo>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SubmitTaskRequest {
    pub prompt: String,
    pub model: Option<String>,
    #[serde(default)]
    pub attachment_names: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ApprovalDecisionRequest {
    pub approved: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateMemoryRequest {
    pub kind: String,
    pub title: String,
    pub content: String,
    pub source: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateMemoryRequest {
    pub title: Option<String>,
    pub content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexedChunk {
    pub id: String,
    pub source_path: String,
    pub chunk_index: i64,
    pub content: String,
    pub sha256: String,
    pub indexed_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexResult {
    pub files_scanned: usize,
    pub files_indexed: usize,
    pub chunks_stored: usize,
    pub skipped_sensitive: usize,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GrantFolderRequest {
    pub path: String,
    pub access: String, // read | read-write
}

#[derive(Debug, Clone, Deserialize)]
pub struct RevokeFolderRequest {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub scope: String,
    pub requires_approval: bool,
    pub risk: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolResult {
    pub tool_id: String,
    pub status: String, // COMPLETED | WAITING_FOR_APPROVAL | FAILED
    pub output: String,
    pub task_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct QuizRequest {
    pub topic: String,
    pub depth: String, // beginner | intermediate | deep
    pub mode: String,  // explain | quiz
    pub model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ResearchRequest {
    pub url: Option<String>,
    pub text: Option<String>,
    pub question: String,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResearchReport {
    pub id: String,
    pub source: String,
    pub question: String,
    pub excerpt_chars: usize,
    pub summary: String,
    pub model_used: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceStatus {
    pub whisper_available: bool,
    pub piper_available: bool,
    pub browser_ptt_supported: bool,
    pub note: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MultimodalRequest {
    pub filename: String,
    pub mime_type: String,
    pub data_base64: String,
    pub prompt: String,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MultimodalResponse {
    pub filename: String,
    pub kind: String, // image | pdf | text
    pub model_used: String,
    pub extracted_chars: usize,
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub model: String,
    pub summary: Option<String>,
    pub message_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub conversation_id: String,
    pub role: String, // user | assistant
    pub content: String,
    pub model_used: Option<String>,
    pub latency_ms: Option<u64>,
    pub sources: Vec<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateConversationRequest {
    pub title: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SendMessageRequest {
    pub content: String,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DevInspectRequest {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevInspectResponse {
    pub path: String,
    pub file_count: usize,
    pub top_entries: Vec<String>,
    pub git_branch: Option<String>,
    pub git_status: Option<String>,
    pub recent_commits: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TerminalRunRequest {
    pub command: String,
    pub cwd: Option<String>,
    #[serde(default)]
    pub elevated: bool,
    #[serde(default)]
    pub shell: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TerminalEntry {
    pub id: String,
    pub command: String,
    pub cwd: String,
    pub mode: String,   // normal | admin
    pub status: String, // COMPLETED | WAITING_FOR_APPROVAL | FAILED | CANCELLED
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub task_id: Option<String>,
    #[serde(default)]
    pub shell: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuraEvent {
    pub id: String,
    pub event_type: String,
    pub source: String,
    pub summary: String,
    pub task_id: Option<String>,
    pub capability: Option<String>,
    pub level: String, // info | ok | warn | error
    pub timestamp: DateTime<Utc>,
}

impl AuraEvent {
    pub fn new(
        event_type: impl Into<String>,
        source: impl Into<String>,
        summary: impl Into<String>,
        level: &str,
        task_id: Option<String>,
        capability: Option<&str>,
    ) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            event_type: event_type.into(),
            source: source.into(),
            summary: summary.into(),
            task_id,
            capability: capability.map(|s| s.to_string()),
            level: level.to_string(),
            timestamp: Utc::now(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShellInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: String, // pwsh | powershell | cmd | wsl
    pub available: bool,
    pub distro: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TerminalProcessInfo {
    pub id: String,
    pub session_id: String,
    pub shell: String,
    pub command: String,
    pub cwd: String,
    pub mode: String,
    pub pid: Option<u32>,
    pub status: String, // RUNNING | KILLING
    pub started_at: DateTime<Utc>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct VclRequest {
    pub input: String,
    pub cwd: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VclResponse {
    pub command: String,
    pub kind: String, // text | table | json | suggestion | error
    pub output: String,
    pub data: Option<serde_json::Value>,
    pub suggested_command: Option<String>,
    pub requires_approval: bool,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiSuggestRequest {
    pub prompt: String,
    pub cwd: Option<String>,
    pub shell: Option<String>,
    pub last_error: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiCommandSuggestion {
    pub prompt: String,
    pub command: String,
    pub explanation: String,
    pub risk: String, // low | medium | high
    pub requires_approval: bool,
    pub model_used: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectInfo {
    pub path: String,
    pub project_type: String,
    pub package_manager: Option<String>,
    pub manifest_files: Vec<String>,
    pub build_command: Option<String>,
    pub test_command: Option<String>,
    pub file_count: usize,
    pub git_branch: Option<String>,
    pub git_status: Option<String>,
    pub recent_commits: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VclAlias {
    pub name: String,
    pub expansion: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveAliasRequest {
    pub name: String,
    pub expansion: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub steps: Vec<String>,
    pub requires_approval: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkflowDefinition {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub version: String,
    pub execution_path: String, // "fast" | "n8n"
    pub trigger_type: String,   // "manual" | "intent" | "webhook" | "schedule"
    pub input_schema_json: String,
    pub output_schema_json: String,
    pub required_permission: String,
    pub requires_approval: bool,
    pub timeout_secs: u64,
    pub max_retries: u32,
    pub idempotent: bool,
    pub enabled: bool,
    pub tested: bool,
    pub archived: bool,
    pub endpoint_or_handler: String,
    pub n8n_template_json: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkflowExecution {
    pub id: String,
    pub workflow_id: String,
    pub workflow_version: String,
    pub request_text: String,
    pub normalized_task: String,
    pub idempotency_key: Option<String>,
    pub path_used: String, // "fast" | "n8n"
    pub stage: String,     // 15-stage lifecycle label
    pub status: String,    // RUNNING | COMPLETED | FAILED | PARTIALLY_COMPLETED | CANCELLED | TIMED_OUT | REQUIRES_APPROVAL
    pub input_json: String,
    pub output_json: Option<String>,
    pub validation_ok: bool,
    pub validation_note: Option<String>,
    pub artifact_id: Option<String>,
    pub persistence_ok: bool,
    pub persistence_error: Option<String>,
    pub retry_count: u32,
    pub duration_ms: u64,
    pub error_class: Option<String>,
    pub error_message: Option<String>,
    pub approval_id: Option<String>,
    pub started_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationArtifact {
    pub id: String,
    pub execution_id: String,
    pub workflow_id: String,
    pub title: String,
    pub content_type: String,
    pub file_path: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub version: i64,
    pub preview: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CircuitBreakerStatus {
    pub state: String, // "CLOSED" | "OPEN" | "HALF_OPEN"
    pub consecutive_failures: u32,
    pub last_error: Option<String>,
    pub retry_after_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationAnalytics {
    pub total_workflows: i64,
    pub active_workflows: i64,
    pub total_executions: i64,
    pub completed_executions: i64,
    pub failed_executions: i64,
    pub cancelled_executions: i64,
    pub pending_approvals: i64,
    pub total_artifacts: i64,
    pub avg_duration_ms: f64,
    pub p95_duration_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ExecuteWorkflowRequest {
    #[serde(default)]
    pub workflow_id: Option<String>,
    #[serde(default)]
    pub intent_prompt: Option<String>,
    #[serde(default)]
    pub input: serde_json::Value,
    #[serde(default)]
    pub idempotency_key: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveWorkflowRequest {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    #[serde(default = "default_wf_version")]
    pub version: String,
    #[serde(default = "default_exec_path")]
    pub execution_path: String,
    #[serde(default = "default_trigger_type")]
    pub trigger_type: String,
    #[serde(default)]
    pub input_schema_json: Option<String>,
    #[serde(default)]
    pub output_schema_json: Option<String>,
    #[serde(default)]
    pub required_permission: Option<String>,
    #[serde(default)]
    pub requires_approval: bool,
    #[serde(default = "default_timeout_secs")]
    pub timeout_secs: u64,
    #[serde(default)]
    pub max_retries: u32,
    #[serde(default = "default_true")]
    pub idempotent: bool,
    #[serde(default)]
    pub endpoint_or_handler: String,
    #[serde(default)]
    pub n8n_template_json: Option<String>,
}

fn default_wf_version() -> String { "1.0.0".into() }
fn default_exec_path() -> String { "fast".into() }
fn default_trigger_type() -> String { "manual".into() }
fn default_timeout_secs() -> u64 { 30 }
fn default_true() -> bool { true }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_lifecycle_transitions_succeed() {
        assert!(TaskState::Created.can_transition_to(TaskState::Planning));
        assert!(TaskState::Planning.can_transition_to(TaskState::WaitingForApproval));
        assert!(TaskState::WaitingForApproval.can_transition_to(TaskState::Running));
        assert!(TaskState::Running.can_transition_to(TaskState::Verifying));
        assert!(TaskState::Verifying.can_transition_to(TaskState::Completed));
    }

    #[test]
    fn invalid_lifecycle_transitions_rejected() {
        assert!(!TaskState::Created.can_transition_to(TaskState::Completed));
        assert!(!TaskState::Completed.can_transition_to(TaskState::Running));
        assert!(!TaskState::Cancelled.can_transition_to(TaskState::Planning));
    }
}
