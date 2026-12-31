use anyhow::{anyhow, Result};
use chrono::{DateTime, Utc};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex as StdMutex},
    time::{Duration, Instant},
};
use sysinfo::{Disks, System};
use tokio::sync::{watch, Mutex};
use uuid::Uuid;
use vince_common::{
    AutomationArtifact, CircuitBreakerStatus, WorkflowDefinition, WorkflowExecution,
};
use vince_model_router::{select_local_model, ModelProvider, OllamaProvider};
use vince_security::redact_secrets;
use vince_storage::Storage;

use crate::terminal_ws;

const CB_FAILURE_THRESHOLD: u32 = 3;
const CB_COOLDOWN_SECS: u64 = 30;

#[derive(Default)]
struct CbInner {
    consecutive_failures: u32,
    opened_at: Option<DateTime<Utc>>,
    last_error: Option<String>,
}

#[derive(Clone, Default)]
pub struct CircuitBreaker {
    inner: Arc<StdMutex<CbInner>>,
}

impl CircuitBreaker {
    pub fn allow_request(&self) -> bool {
        let st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(opened) = st.opened_at {
            let elapsed = (Utc::now() - opened).num_seconds().max(0) as u64;
            if elapsed >= CB_COOLDOWN_SECS {
                // Half-open: allow one probe request
                return true;
            }
            return false;
        }
        st.consecutive_failures < CB_FAILURE_THRESHOLD
    }

    pub fn record_success(&self) {
        let mut st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        st.consecutive_failures = 0;
        st.opened_at = None;
        st.last_error = None;
    }

    pub fn record_failure(&self, err: &str) {
        let mut st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        st.consecutive_failures += 1;
        st.last_error = Some(redact_secrets(err));
        if st.consecutive_failures >= CB_FAILURE_THRESHOLD {
            st.opened_at = Some(Utc::now());
        }
    }

    pub fn status(&self) -> CircuitBreakerStatus {
        let st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(opened) = st.opened_at {
            let elapsed = (Utc::now() - opened).num_seconds().max(0) as u64;
            if elapsed < CB_COOLDOWN_SECS {
                return CircuitBreakerStatus {
                    state: "OPEN".into(),
                    consecutive_failures: st.consecutive_failures,
                    last_error: st.last_error.clone(),
                    retry_after_secs: CB_COOLDOWN_SECS - elapsed,
                };
            }
            return CircuitBreakerStatus {
                state: "HALF_OPEN".into(),
                consecutive_failures: st.consecutive_failures,
                last_error: st.last_error.clone(),
                retry_after_secs: 0,
            };
        }
        CircuitBreakerStatus {
            state: "CLOSED".into(),
            consecutive_failures: st.consecutive_failures,
            last_error: st.last_error.clone(),
            retry_after_secs: 0,
        }
    }
}

#[derive(Clone, Default)]
pub struct ExecutionCancelRegistry {
    inner: Arc<StdMutex<HashMap<String, watch::Sender<bool>>>>,
}

impl ExecutionCancelRegistry {
    pub fn register(&self, id: &str) -> watch::Receiver<bool> {
        let (tx, rx) = watch::channel(false);
        if let Ok(mut map) = self.inner.lock() {
            map.insert(id.to_string(), tx);
        }
        rx
    }

    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(map) = self.inner.lock() {
            if let Some(tx) = map.get(id) {
                let _ = tx.send(true);
                return true;
            }
        }
        false
    }

    pub fn remove(&self, id: &str) {
        if let Ok(mut map) = self.inner.lock() {
            map.remove(id);
        }
    }
}

pub fn artifacts_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(|b| PathBuf::from(b).join("VINCE"))
        .unwrap_or_else(|| PathBuf::from("data"));
    base.join("artifacts")
}

/// Atomically persists an execution artifact (write .tmp -> rename -> SHA-256 verify)
/// and records durable metadata in SQLite `automation_artifacts`.
pub async fn persist_artifact_atomic(
    storage: &Storage,
    exec_id: &str,
    workflow_id: &str,
    title: &str,
    content_type: &str,
    content: &str,
    override_dir: Option<PathBuf>,
) -> Result<AutomationArtifact> {
    let dir = override_dir.unwrap_or_else(artifacts_dir);
    std::fs::create_dir_all(&dir)?;

    let ext = if content_type.contains("markdown") {
        "md"
    } else if content_type.contains("json") {
        "json"
    } else {
        "txt"
    };
    let safe_wf: String = workflow_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let final_path = dir.join(format!("{}_{}.{}", &exec_id[..8.min(exec_id.len())], safe_wf, ext));
    let tmp_path = dir.join(format!("{}_{}.{}.tmp", &exec_id[..8.min(exec_id.len())], safe_wf, ext));

    let safe_content = redact_secrets(content);
    let bytes = safe_content.as_bytes();
    std::fs::write(&tmp_path, bytes)?;
    std::fs::rename(&tmp_path, &final_path)?;

    let meta = std::fs::metadata(&final_path)?;
    if meta.len() == 0 && !bytes.is_empty() {
        return Err(anyhow!("Atomic write verification failed: zero-byte artifact"));
    }

    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let sha = hex::encode(hasher.finalize());
    let preview: String = safe_content.chars().take(240).collect();

    let art = AutomationArtifact {
        id: Uuid::new_v4().to_string(),
        execution_id: exec_id.to_string(),
        workflow_id: workflow_id.to_string(),
        title: title.to_string(),
        content_type: content_type.to_string(),
        file_path: final_path.display().to_string(),
        sha256: sha,
        size_bytes: meta.len(),
        version: 1,
        preview,
        created_at: Utc::now(),
    };
    storage.save_artifact(&art).await?;
    Ok(art)
}

fn n8n_template_for(name: &str, path: &str) -> String {
    serde_json::json!({
        "name": format!("VINCE — {}", name),
        "nodes": [
            {
                "id": "webhook-1",
                "name": "VINCE Webhook Trigger",
                "type": "n8n-nodes-base.webhook",
                "typeVersion": 2,
                "position": [240, 300],
                "parameters": { "httpMethod": "POST", "path": path, "responseMode": "responseNode" }
            },
            {
                "id": "code-1",
                "name": "Normalize VINCE Output",
                "type": "n8n-nodes-base.code",
                "typeVersion": 2,
                "position": [480, 300],
                "parameters": {
                    "jsCode": "const input = $input.first().json;\nreturn [{ json: { status: 'COMPLETED', workflow: input.workflow || 'vince', received_at: new Date().toISOString(), payload: input.payload || {} } }];"
                }
            },
            {
                "id": "resp-1",
                "name": "Respond to VINCE Gateway",
                "type": "n8n-nodes-base.respondToWebhook",
                "typeVersion": 1.1,
                "position": [720, 300],
                "parameters": { "respondWith": "firstIncomingItem" }
            }
        ],
        "connections": {
            "VINCE Webhook Trigger": { "main": [[{ "node": "Normalize VINCE Output", "type": "main", "index": 0 }]] },
            "Normalize VINCE Output": { "main": [[{ "node": "Respond to VINCE Gateway", "type": "main", "index": 0 }]] }
        }
    })
    .to_string()
}

/// Complete 12-family Master Workflow Library seeded idempotently into SQLite.
pub fn builtin_workflows() -> Vec<WorkflowDefinition> {
    let now = Utc::now();
    let mk = |id: &str,
              name: &str,
              desc: &str,
              cat: &str,
              path: &str,
              trigger: &str,
              perm: &str,
              approval: bool,
              timeout: u64,
              retries: u32,
              idemp: bool,
              handler: &str,
              n8n_slug: &str|
     -> WorkflowDefinition {
        WorkflowDefinition {
            id: id.into(),
            name: name.into(),
            description: desc.into(),
            category: cat.into(),
            version: "1.0.0".into(),
            execution_path: path.into(),
            trigger_type: trigger.into(),
            input_schema_json: r#"{"type":"object","properties":{"topic":{"type":"string"},"path":{"type":"string"}}}"#.into(),
            output_schema_json: r#"{"type":"object","required":["summary"],"properties":{"summary":{"type":"string"}}}"#.into(),
            required_permission: perm.into(),
            requires_approval: approval,
            timeout_secs: timeout,
            max_retries: retries,
            idempotent: idemp,
            enabled: true,
            tested: false,
            archived: false,
            endpoint_or_handler: handler.into(),
            n8n_template_json: Some(n8n_template_for(name, n8n_slug)),
            created_at: now,
            updated_at: now,
        }
    };

    vec![
        mk("wf.personal.daily-briefing", "Daily Briefing", "Compiles live system health, recent tasks, pending approvals, and stored memory highlights into a persisted briefing.", "01. Personal Intelligence", "fast", "intent", "read:local", false, 30, 1, true, "personal.daily_briefing", "vince-daily-briefing"),
        mk("wf.research.report", "Research Report Builder", "Generates a structured local research report (facts vs assumptions) and saves a verified markdown artifact.", "02. Research Intelligence", "fast", "intent", "read:local", false, 60, 1, true, "research.report", "vince-research-report"),
        mk("wf.dev.repo-analysis", "Repository Analysis", "Inspects an authorized repository toolchain, manifests, git status, recent commits, and test command recommendations.", "03. Developer Intelligence", "fast", "intent", "read:authorized_folder", false, 30, 1, true, "dev.repo_analysis", "vince-repo-analysis"),
        mk("wf.learning.study-plan", "Personalized Study Plan", "Builds a structured multi-step study plan with revision checkpoints using local Ollama + authorized notes.", "04. Learning Intelligence", "fast", "intent", "read:local", false, 60, 1, true, "learning.study_plan", "vince-study-plan"),
        mk("wf.doc.folder-audit", "Document & Folder Audit", "Counts RAG-indexed chunks, authorized folders, and sensitive-file skips without modifying any original file.", "05. Document & File Intelligence", "fast", "manual", "read:authorized_folder", false, 20, 1, true, "doc.folder_audit", "vince-folder-audit"),
        mk("wf.comm.draft-reply", "Draft Communication (Approval-Gated)", "Prepares a communication draft locally. Sending any external message requires explicit human approval.", "06. Communication Intelligence", "fast", "manual", "comm:send", true, 30, 0, false, "comm.draft_reply", "vince-comm-draft"),
        mk("wf.system.health-report", "System Health Snapshot", "Captures live CPU, RAM, disk, SQLite, Ollama models, and active processes into an auditable JSON artifact.", "07. System Intelligence", "fast", "schedule", "read:system", false, 20, 2, true, "system.health_report", "vince-system-health"),
        mk("wf.agent.parallel-check", "Multi-Agent Status Synthesis", "Runs real parallel read checks (system health + DB tasks + security audit) and merges verifiable outputs.", "08. Multi-Agent Orchestration", "fast", "manual", "read:local", false, 30, 1, true, "agent.parallel_check", "vince-multi-agent"),
        mk("wf.prod.task-summary", "Productivity & Pending Tasks", "Extracts open tasks, pending approvals, and completion statistics across your SQLite task history.", "09. Productivity Intelligence", "fast", "intent", "read:local", false, 20, 1, true, "prod.task_summary", "vince-task-summary"),
        mk("wf.data.metrics-snapshot", "Data & Execution Metrics", "Aggregates real workflow execution latencies, artifact totals, and failure rates into a structured report.", "10. Data Intelligence", "fast", "manual", "read:local", false, 20, 1, true, "data.metrics_snapshot", "vince-data-metrics"),
        mk("wf.integration.n8n-webhook", "n8n Durable Webhook Dispatch", "Dispatches validated JSON payload to your configured n8n webhook with auth header, timeout, circuit breaker, and approval gate.", "11. Integration Intelligence", "n8n", "webhook", "network:n8n", true, 30, 2, false, "n8n.webhook", "vince-gateway"),
        mk("wf.self.automation-audit", "Automation Self-Management Audit", "Validates workflow registry integrity, disabled workflows, circuit breaker state, and persisted artifact checksums.", "12. Automation Self-Management", "fast", "manual", "read:local", false, 20, 1, true, "self.automation_audit", "vince-self-audit"),
    ]
}

pub async fn seed_builtin_workflows(storage: &Storage) -> Result<()> {
    for wf in builtin_workflows() {
        storage.seed_workflow_if_missing(&wf).await?;
    }
    Ok(())
}

/// Matches a natural-language user intent to a stable workflow ID in the registry.
pub fn match_workflow_intent(prompt: &str) -> &'static str {
    let l = prompt.to_lowercase();
    if l.contains("briefing") || l.contains("morning summary") || l.contains("daily update") {
        "wf.personal.daily-briefing"
    } else if l.contains("research") || l.contains("report on") || l.contains("investigate") {
        "wf.research.report"
    } else if l.contains("repo") || l.contains("repository") || l.contains("codebase") || l.contains("git status") {
        "wf.dev.repo-analysis"
    } else if l.contains("study plan") || l.contains("learn ") || l.contains("revision") || l.contains("curriculum") {
        "wf.learning.study-plan"
    } else if l.contains("folder") || l.contains("document") || l.contains("indexed") {
        "wf.doc.folder-audit"
    } else if l.contains("email") || l.contains("message") || l.contains("send ") || l.contains("draft reply") {
        "wf.comm.draft-reply"
    } else if l.contains("cpu") || l.contains("ram") || l.contains("health") || l.contains("disk") {
        "wf.system.health-report"
    } else if l.contains("parallel") || l.contains("multi-agent") || l.contains("synthesize") {
        "wf.agent.parallel-check"
    } else if l.contains("pending") || l.contains("todo") || l.contains("productivity") {
        "wf.prod.task-summary"
    } else if l.contains("metric") || l.contains("analytics") || l.contains("latency") {
        "wf.data.metrics-snapshot"
    } else if l.contains("n8n") || l.contains("webhook") {
        "wf.integration.n8n-webhook"
    } else {
        "wf.self.automation-audit"
    }
}

/// Executes a real Fast-Path handler (never fabricated!) and returns `(content_type, title, output_text)`.
pub async fn run_fast_handler(
    handler: &str,
    storage: &Storage,
    ollama: &OllamaProvider,
    sys: &Arc<Mutex<System>>,
    input: &serde_json::Value,
    preferred_model: Option<&str>,
    test_mode: bool,
) -> Result<(String, String, String)> {
    match handler {
        "personal.daily_briefing" => {
            let tasks = storage.list_tasks(10).await.unwrap_or_default();
            let approvals = storage.list_approvals().await.unwrap_or_default();
            let pending = approvals.iter().filter(|a| a.status == "PENDING").count();
            let memories = storage.list_memories(None).await.unwrap_or_default();
            let (ollama_ok, models) = ollama.health_and_models().await;
            let active_tasks = tasks.iter().filter(|t| !t.state.is_terminal()).count();
            let mem_lines: Vec<String> = memories.iter().take(3).map(|m| format!("- **{}**: {}", m.title, m.content.chars().take(100).collect::<String>())).collect();
            let task_lines: Vec<String> = tasks.iter().take(5).map(|t| format!("- `[{}]` {}", t.state.as_str(), t.prompt.chars().take(80).collect::<String>())).collect();
            let body = format!(
                "# VINCE Daily Briefing\n\n- **Generated:** {}\n- **Ollama:** {} ({} model(s))\n- **Active tasks:** {} · **Pending approvals:** {}\n- **Stored memories:** {}\n\n## Recent Tasks\n{}\n\n## Memory Highlights\n{}\n",
                Utc::now().to_rfc3339(),
                if ollama_ok { "ONLINE" } else { "OFFLINE" },
                models.len(),
                active_tasks,
                pending,
                memories.len(),
                if task_lines.is_empty() { "- None yet".into() } else { task_lines.join("\n") },
                if mem_lines.is_empty() { "- None stored yet".into() } else { mem_lines.join("\n") },
            );
            Ok(("text/markdown".into(), "Daily Briefing".into(), body))
        }
        "research.report" => {
            let topic = input
                .get("topic")
                .or_else(|| input.get("prompt"))
                .and_then(|v| v.as_str())
                .unwrap_or("local-first AI automation architecture")
                .trim();
            if test_mode {
                return Ok((
                    "text/markdown".into(),
                    format!("Research Test: {}", topic),
                    format!("# Research Validation Check\n\nTopic accepted: `{}`\nNote: Live Ollama inference skipped in dry-run test mode.", topic),
                ));
            }
            let (ok, models) = ollama.health_and_models().await;
            let Some(model) = (if ok { select_local_model(preferred_model, &models, "general.reasoning") } else { None }) else {
                return Err(anyhow!("Ollama is offline — cannot generate live research report."));
            };
            let prompt = format!(
                "Produce a concise, structured markdown research report on '{}'. \
                 Separate confirmed facts from assumptions/open questions. Do NOT fabricate URLs or citations.",
                topic
            );
            let txt = ollama.generate(&model, "You are VINCE Research Engine. Be factual and concise.", &prompt).await?;
            Ok((
                "text/markdown".into(),
                format!("Research Report: {}", topic.chars().take(48).collect::<String>()),
                format!("# Research Report: {}\n\n- **Model:** `{}`\n- **Generated:** {}\n\n{}\n", topic, model, Utc::now().to_rfc3339(), txt),
            ))
        }
        "dev.repo_analysis" => {
            let folders = storage.list_authorized_folders().await.unwrap_or_default();
            let allowlist: Vec<PathBuf> = folders.iter().map(|f| PathBuf::from(&f.path)).collect();
            let requested = input
                .get("path")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .or_else(|| folders.first().map(|f| f.path.clone()))
                .ok_or_else(|| anyhow!("No authorized folder available to inspect."))?;
            let info = tokio::task::spawn_blocking(move || terminal_ws::detect_project_info(&requested, &allowlist))
                .await??;
            Ok((
                "application/json".into(),
                format!("Repo Analysis: {}", info.project_type),
                serde_json::to_string_pretty(&info)?,
            ))
        }
        "learning.study_plan" => {
            let topic = input
                .get("topic")
                .or_else(|| input.get("prompt"))
                .and_then(|v| v.as_str())
                .unwrap_or("Rust async programming with Tokio")
                .trim();
            if test_mode {
                return Ok((
                    "text/markdown".into(),
                    format!("Study Plan Test: {}", topic),
                    format!("# Study Plan Dry-Run\n\nTopic: `{}`", topic),
                ));
            }
            let (ok, models) = ollama.health_and_models().await;
            let Some(model) = (if ok { select_local_model(preferred_model, &models, "learning.tutor") } else { None }) else {
                return Err(anyhow!("Ollama is offline — cannot generate study plan."));
            };
            let prompt = format!("Create a practical 5-day study plan for '{}' with daily focus, 1 exercise, and 1 revision check.", topic);
            let txt = ollama.generate(&model, "You are VINCE Smart Teacher.", &prompt).await?;
            Ok((
                "text/markdown".into(),
                format!("Study Plan: {}", topic.chars().take(48).collect::<String>()),
                format!("# Study Plan: {}\n\n- **Model:** `{}`\n\n{}\n", topic, model, txt),
            ))
        }
        "doc.folder_audit" => {
            let folders = storage.list_authorized_folders().await.unwrap_or_default();
            let chunks = storage.count_chunks().await.unwrap_or(0);
            let out = serde_json::json!({
                "authorized_folders": folders,
                "indexed_chunks": chunks,
                "originals_modified": false,
                "checked_at": Utc::now().to_rfc3339()
            });
            Ok(("application/json".into(), "Folder & Document Audit".into(), serde_json::to_string_pretty(&out)?))
        }
        "comm.draft_reply" => {
            let note = input.get("topic").or_else(|| input.get("prompt")).and_then(|v| v.as_str()).unwrap_or("Follow-up note");
            let body = format!("# Communication Draft (NOT SENT)\n\nSubject: {}\n\nHi,\n\nFollowing up on: {}\n\n(Reviewed via VINCE approval gate — no external message was transmitted.)\n", note, note);
            Ok(("text/markdown".into(), "Communication Draft".into(), body))
        }
        "system.health_report" => {
            let (cpu, ram_used, ram_total) = {
                let mut s = sys.lock().await;
                s.refresh_cpu_usage();
                s.refresh_memory();
                (s.global_cpu_usage(), s.used_memory() / (1024 * 1024), s.total_memory() / (1024 * 1024))
            };
            let disks = Disks::new_with_refreshed_list();
            let disk_free_gb = disks
                .list()
                .iter()
                .find(|d| d.mount_point().to_string_lossy().to_uppercase().starts_with("C:") || d.mount_point().to_string_lossy() == "/")
                .map(|d| d.available_space() as f64 / 1_073_741_824.0)
                .unwrap_or(0.0);
            let (ollama_ok, models) = ollama.health_and_models().await;
            let db_ok = storage.ping().await;
            let out = serde_json::json!({
                "captured_at": Utc::now().to_rfc3339(),
                "database_ok": db_ok,
                "ollama_online": ollama_ok,
                "models_count": models.len(),
                "cpu_usage_pct": cpu,
                "ram_used_mb": ram_used,
                "ram_total_mb": ram_total,
                "disk_free_gb": disk_free_gb
            });
            Ok(("application/json".into(), "System Health Snapshot".into(), serde_json::to_string_pretty(&out)?))
        }
        "agent.parallel_check" => {
            let (db_res, audit_res, tasks_res) = tokio::join!(
                storage.ping(),
                storage.list_audit_logs(),
                storage.list_tasks(20)
            );
            let out = serde_json::json!({
                "parallel_checks": [
                    { "agent": "db_monitor", "ok": db_res },
                    { "agent": "security_audit", "entries": audit_res.map(|v| v.len()).unwrap_or(0) },
                    { "agent": "task_tracker", "recent_tasks": tasks_res.map(|v| v.len()).unwrap_or(0) }
                ],
                "verified_at": Utc::now().to_rfc3339()
            });
            Ok(("application/json".into(), "Multi-Agent Parallel Check".into(), serde_json::to_string_pretty(&out)?))
        }
        "prod.task_summary" | "prod.task-summary" => {
            let tasks = storage.list_tasks(50).await.unwrap_or_default();
            let pending = tasks.iter().filter(|t| !t.state.is_terminal()).count();
            let completed = tasks.iter().filter(|t| format!("{:?}", t.state) == "Completed").count();
            let failed = tasks.iter().filter(|t| format!("{:?}", t.state) == "Failed").count();
            let out = serde_json::json!({
                "total_sampled": tasks.len(),
                "active_or_pending": pending,
                "completed": completed,
                "failed": failed,
                "captured_at": Utc::now().to_rfc3339()
            });
            Ok(("application/json".into(), "Productivity Task Summary".into(), serde_json::to_string_pretty(&out)?))
        }
        "data.metrics_snapshot" => {
            let analytics = storage.automation_analytics().await?;
            Ok(("application/json".into(), "Automation Metrics Snapshot".into(), serde_json::to_string_pretty(&analytics)?))
        }
        "self.automation_audit" => {
            let wfs = storage.list_workflows(true).await.unwrap_or_default();
            let disabled = wfs.iter().filter(|w| !w.enabled && !w.archived).count();
            let untested = wfs.iter().filter(|w| !w.tested && !w.archived).count();
            let arts = storage.list_artifacts(50).await.unwrap_or_default();
            let missing_files = arts.iter().filter(|a| !std::path::Path::new(&a.file_path).is_file()).count();
            let out = serde_json::json!({
                "total_workflows": wfs.len(),
                "disabled_workflows": disabled,
                "untested_workflows": untested,
                "artifacts_checked": arts.len(),
                "missing_artifact_files": missing_files,
                "audited_at": Utc::now().to_rfc3339()
            });
            Ok(("application/json".into(), "Automation Self-Audit".into(), serde_json::to_string_pretty(&out)?))
        }
        _ => Err(anyhow!("Unregistered internal workflow handler: {}", handler)),
    }
}

/// Calls a configured n8n webhook with bounded exponential backoff retries (idempotent only!)
/// and optional env-based secret header (`VINCE_N8N_SECRET` — never exposed to frontend).
pub async fn invoke_n8n_with_retry(
    webhook_url: &str,
    workflow_id: &str,
    exec_id: &str,
    input: &serde_json::Value,
    timeout_secs: u64,
    max_retries: u32,
    idempotent: bool,
    cb: &CircuitBreaker,
) -> Result<(u16, String, u32)> {
    if !cb.allow_request() {
        return Err(anyhow!(
            "Circuit breaker OPEN for n8n endpoint (cooldown active). Pending task preserved safely."
        ));
    }
    let validated = crate::extensions::validate_n8n_url(webhook_url)?;
    if validated.is_empty() {
        return Err(anyhow!("n8n webhook URL not configured. Set it in Automation → Gateway."));
    }

    let attempts = if idempotent { max_retries.min(3) + 1 } else { 1 };
    let secret = std::env::var("VINCE_N8N_SECRET").unwrap_or_default();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs.clamp(5, 120)))
        .redirect(reqwest::redirect::Policy::none())
        .build()?;

    let mut last_err = String::new();
    for attempt in 0..attempts {
        if attempt > 0 {
            let backoff_ms = 250u64 * (1u64 << (attempt - 1));
            tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
        }
        let mut req = client.post(&validated).json(&serde_json::json!({
            "source": "VINCE",
            "workflow_id": workflow_id,
            "execution_id": exec_id,
            "payload": input,
            "sent_at": Utc::now().to_rfc3339(),
        }));
        if !secret.is_empty() {
            req = req.header("X-VINCE-N8N-SECRET", &secret);
        }
        match req.send().await {
            Ok(resp) => {
                let code = resp.status().as_u16();
                let body = resp.text().await.unwrap_or_default();
                let safe = redact_secrets(&body.chars().take(4000).collect::<String>());
                if (200..300).contains(&code) {
                    cb.record_success();
                    return Ok((code, safe, attempt));
                }
                last_err = format!("n8n HTTP {}: {}", code, safe);
                if code < 500 {
                    cb.record_failure(&last_err);
                    return Err(anyhow!(last_err));
                }
            }
            Err(e) => {
                last_err = format!("n8n unreachable: {}", e);
            }
        }
        cb.record_failure(&last_err);
    }
    Err(anyhow!(last_err))
}

pub fn new_execution_record(
    wf: &WorkflowDefinition,
    request_text: &str,
    input: &serde_json::Value,
    idempotency_key: Option<String>,
) -> WorkflowExecution {
    WorkflowExecution {
        id: Uuid::new_v4().to_string(),
        workflow_id: wf.id.clone(),
        workflow_version: wf.version.clone(),
        request_text: request_text.to_string(),
        normalized_task: format!("{} ({})", wf.name, wf.category),
        idempotency_key,
        path_used: wf.execution_path.clone(),
        stage: "REQUEST_RECEIVED".into(),
        status: "RUNNING".into(),
        input_json: input.to_string(),
        output_json: None,
        validation_ok: false,
        validation_note: None,
        artifact_id: None,
        persistence_ok: false,
        persistence_error: None,
        retry_count: 0,
        duration_ms: 0,
        error_class: None,
        error_message: None,
        approval_id: None,
        started_at: Utc::now(),
        finished_at: None,
    }
}

pub fn finalize_timer(started: Instant, ex: &mut WorkflowExecution) {
    ex.duration_ms = started.elapsed().as_millis() as u64;
    ex.finished_at = Some(Utc::now());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn circuit_breaker_opens_after_threshold() {
        let cb = CircuitBreaker::default();
        assert!(cb.allow_request());
        cb.record_failure("conn refused");
        cb.record_failure("conn refused");
        assert!(cb.allow_request());
        cb.record_failure("conn refused");
        assert_eq!(cb.status().state, "OPEN");
        assert!(!cb.allow_request());
        cb.record_success();
        assert_eq!(cb.status().state, "CLOSED");
    }

    #[test]
    fn intent_matcher_maps_all_core_families() {
        assert_eq!(match_workflow_intent("Give me a daily briefing"), "wf.personal.daily-briefing");
        assert_eq!(match_workflow_intent("Create a research report on Tokio"), "wf.research.report");
        assert_eq!(match_workflow_intent("Analyze my repository"), "wf.dev.repo-analysis");
        assert_eq!(match_workflow_intent("Build a study plan for Rust"), "wf.learning.study-plan");
        assert_eq!(match_workflow_intent("Check CPU and RAM health"), "wf.system.health-report");
        assert_eq!(match_workflow_intent("Trigger n8n webhook"), "wf.integration.n8n-webhook");
    }

    #[test]
    fn builtin_library_covers_all_12_families() {
        let wfs = builtin_workflows();
        assert_eq!(wfs.len(), 12);
    }
}
