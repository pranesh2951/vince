use anyhow::Result;
use chrono::{DateTime, Utc};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    Row, SqlitePool,
};
use std::str::FromStr;
use uuid::Uuid;
use vince_common::{
    ApprovalItem, AuditEntry, AuthorizedFolder, AutomationAnalytics, AutomationArtifact,
    ChatMessage, ConversationSummary, IndexedChunk, MemoryItem, ResearchReport, TaskRecord,
    TaskState, TerminalEntry, TimelineEvent, VclAlias, WorkflowDefinition, WorkflowExecution,
};

#[derive(Clone)]
pub struct Storage {
    pool: SqlitePool,
}

impl Storage {
    pub async fn open(database_url: &str) -> Result<Self> {
        let opts = SqliteConnectOptions::from_str(database_url)?
            .create_if_missing(true)
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(opts)
            .await?;
        let store = Self { pool };
        store.migrate().await?;
        Ok(store)
    }

    async fn migrate(&self) -> Result<()> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                prompt TEXT NOT NULL,
                intent TEXT NOT NULL,
                model_used TEXT,
                state TEXT NOT NULL,
                output TEXT,
                error TEXT,
                requires_approval INTEGER NOT NULL DEFAULT 0,
                permission_scope TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS task_events (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                stage TEXT NOT NULL,
                summary TEXT NOT NULL,
                level TEXT NOT NULL,
                FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS approvals (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL,
                action TEXT NOT NULL,
                scope TEXT NOT NULL,
                reason TEXT NOT NULL,
                risk TEXT NOT NULL,
                created_at TEXT NOT NULL,
                status TEXT NOT NULL,
                FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                source TEXT NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS authorized_folders (
                path TEXT PRIMARY KEY,
                access TEXT NOT NULL,
                granted_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS audit_logs (
                id TEXT PRIMARY KEY,
                timestamp TEXT NOT NULL,
                actor TEXT NOT NULL,
                action TEXT NOT NULL,
                target TEXT NOT NULL,
                decision TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS indexed_chunks (
                id TEXT PRIMARY KEY,
                source_path TEXT NOT NULL,
                chunk_index INTEGER NOT NULL,
                content TEXT NOT NULL,
                sha256 TEXT NOT NULL,
                indexed_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS research_reports (
                id TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                question TEXT NOT NULL,
                excerpt_chars INTEGER NOT NULL,
                summary TEXT NOT NULL,
                model_used TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                model TEXT NOT NULL,
                summary TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS chat_messages (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                model_used TEXT,
                latency_ms INTEGER,
                sources_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS terminal_logs (
                id TEXT PRIMARY KEY,
                command TEXT NOT NULL,
                cwd TEXT NOT NULL,
                mode TEXT NOT NULL,
                status TEXT NOT NULL,
                stdout TEXT NOT NULL,
                stderr TEXT NOT NULL,
                exit_code INTEGER,
                duration_ms INTEGER NOT NULL,
                task_id TEXT,
                shell TEXT,
                session_id TEXT,
                created_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        // Idempotent migration for existing databases created before shell/session_id existed.
        let _ = sqlx::query("ALTER TABLE terminal_logs ADD COLUMN shell TEXT").execute(&self.pool).await;
        let _ = sqlx::query("ALTER TABLE terminal_logs ADD COLUMN session_id TEXT").execute(&self.pool).await;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS vcl_aliases (
                name TEXT PRIMARY KEY,
                expansion TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS workflow_registry (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                category TEXT NOT NULL,
                version TEXT NOT NULL,
                execution_path TEXT NOT NULL,
                trigger_type TEXT NOT NULL,
                input_schema_json TEXT NOT NULL,
                output_schema_json TEXT NOT NULL,
                required_permission TEXT NOT NULL,
                requires_approval INTEGER NOT NULL DEFAULT 0,
                timeout_secs INTEGER NOT NULL DEFAULT 30,
                max_retries INTEGER NOT NULL DEFAULT 1,
                idempotent INTEGER NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1,
                tested INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                endpoint_or_handler TEXT NOT NULL,
                n8n_template_json TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS workflow_executions (
                id TEXT PRIMARY KEY,
                workflow_id TEXT NOT NULL,
                workflow_version TEXT NOT NULL,
                request_text TEXT NOT NULL,
                normalized_task TEXT NOT NULL,
                idempotency_key TEXT,
                path_used TEXT NOT NULL,
                stage TEXT NOT NULL,
                status TEXT NOT NULL,
                input_json TEXT NOT NULL,
                output_json TEXT,
                validation_ok INTEGER NOT NULL DEFAULT 0,
                validation_note TEXT,
                artifact_id TEXT,
                persistence_ok INTEGER NOT NULL DEFAULT 0,
                persistence_error TEXT,
                retry_count INTEGER NOT NULL DEFAULT 0,
                duration_ms INTEGER NOT NULL DEFAULT 0,
                error_class TEXT,
                error_message TEXT,
                approval_id TEXT,
                started_at TEXT NOT NULL,
                finished_at TEXT
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query("CREATE INDEX IF NOT EXISTS idx_wf_exec_idem ON workflow_executions(idempotency_key)")
            .execute(&self.pool)
            .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS automation_artifacts (
                id TEXT PRIMARY KEY,
                execution_id TEXT NOT NULL,
                workflow_id TEXT NOT NULL,
                title TEXT NOT NULL,
                content_type TEXT NOT NULL,
                file_path TEXT NOT NULL,
                sha256 TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                preview TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    pub async fn ping(&self) -> bool {
        sqlx::query("SELECT 1").execute(&self.pool).await.is_ok()
    }

    pub async fn insert_task(&self, task: &TaskRecord) -> Result<()> {
        sqlx::query(
            r#"
            INSERT INTO tasks (id, user_id, prompt, intent, model_used, state, output, error, requires_approval, permission_scope, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            "#,
        )
        .bind(&task.id)
        .bind(&task.user_id)
        .bind(&task.prompt)
        .bind(&task.intent)
        .bind(&task.model_used)
        .bind(task.state.as_str())
        .bind(&task.output)
        .bind(&task.error)
        .bind(if task.requires_approval { 1i64 } else { 0i64 })
        .bind(&task.permission_scope)
        .bind(task.created_at.to_rfc3339())
        .bind(task.updated_at.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn update_task(
        &self,
        id: &str,
        state: TaskState,
        model_used: Option<&str>,
        output: Option<&str>,
        error: Option<&str>,
    ) -> Result<()> {
        sqlx::query(
            r#"
            UPDATE tasks
            SET state = ?1,
                model_used = COALESCE(?2, model_used),
                output = COALESCE(?3, output),
                error = ?4,
                updated_at = ?5
            WHERE id = ?6
            "#,
        )
        .bind(state.as_str())
        .bind(model_used)
        .bind(output)
        .bind(error)
        .bind(Utc::now().to_rfc3339())
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn add_event(&self, ev: &TimelineEvent) -> Result<()> {
        sqlx::query(
            "INSERT INTO task_events (id, task_id, timestamp, stage, summary, level) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )
        .bind(&ev.id)
        .bind(&ev.task_id)
        .bind(ev.timestamp.to_rfc3339())
        .bind(&ev.stage)
        .bind(&ev.summary)
        .bind(&ev.level)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn get_task(&self, id: &str) -> Result<Option<TaskRecord>> {
        let row = sqlx::query("SELECT * FROM tasks WHERE id = ?1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        let Some(r) = row else { return Ok(None); };
        let events = self.list_events(id).await?;
        Ok(Some(row_to_task(r, events)))
    }

    pub async fn list_tasks(&self, limit: i64) -> Result<Vec<TaskRecord>> {
        let rows = sqlx::query("SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?1")
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        let mut out = Vec::with_capacity(rows.len());
        for r in rows {
            let id: String = r.get("id");
            let events = self.list_events(&id).await?;
            out.push(row_to_task(r, events));
        }
        Ok(out)
    }

    async fn list_events(&self, task_id: &str) -> Result<Vec<TimelineEvent>> {
        let rows = sqlx::query(
            "SELECT * FROM task_events WHERE task_id = ?1 ORDER BY timestamp ASC",
        )
        .bind(task_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| TimelineEvent {
                id: r.get("id"),
                task_id: r.get("task_id"),
                timestamp: parse_dt(r.get::<String, _>("timestamp")),
                stage: r.get("stage"),
                summary: r.get("summary"),
                level: r.get("level"),
            })
            .collect())
    }

    pub async fn insert_approval(&self, ap: &ApprovalItem) -> Result<()> {
        sqlx::query(
            "INSERT INTO approvals (id, task_id, action, scope, reason, risk, created_at, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )
        .bind(&ap.id)
        .bind(&ap.task_id)
        .bind(&ap.action)
        .bind(&ap.scope)
        .bind(&ap.reason)
        .bind(&ap.risk)
        .bind(ap.created_at.to_rfc3339())
        .bind(&ap.status)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_approvals(&self) -> Result<Vec<ApprovalItem>> {
        let rows = sqlx::query("SELECT * FROM approvals ORDER BY created_at DESC LIMIT 100")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| ApprovalItem {
                id: r.get("id"),
                task_id: r.get("task_id"),
                action: r.get("action"),
                scope: r.get("scope"),
                reason: r.get("reason"),
                risk: r.get("risk"),
                created_at: parse_dt(r.get::<String, _>("created_at")),
                status: r.get("status"),
            })
            .collect())
    }

    pub async fn decide_approval(&self, id: &str, status: &str) -> Result<Option<ApprovalItem>> {
        let res = sqlx::query("UPDATE approvals SET status = ?1 WHERE id = ?2 AND status = 'PENDING'")
            .bind(status)
            .bind(id)
            .execute(&self.pool)
            .await?;
        // SEC-01: prevent replay against already-decided approvals.
        if res.rows_affected() == 0 {
            return Ok(None);
        }
        let row = sqlx::query("SELECT * FROM approvals WHERE id = ?1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| ApprovalItem {
            id: r.get("id"),
            task_id: r.get("task_id"),
            action: r.get("action"),
            scope: r.get("scope"),
            reason: r.get("reason"),
            risk: r.get("risk"),
            created_at: parse_dt(r.get::<String, _>("created_at")),
            status: r.get("status"),
        }))
    }

    pub async fn create_memory(&self, kind: &str, title: &str, content: &str, source: &str) -> Result<MemoryItem> {
        let now = Utc::now();
        let item = MemoryItem {
            id: Uuid::new_v4().to_string(),
            kind: kind.to_string(),
            title: title.to_string(),
            content: content.to_string(),
            source: source.to_string(),
            version: 1,
            created_at: now,
            updated_at: now,
        };
        sqlx::query(
            "INSERT INTO memories (id, kind, title, content, source, version, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )
        .bind(&item.id)
        .bind(&item.kind)
        .bind(&item.title)
        .bind(&item.content)
        .bind(&item.source)
        .bind(item.version)
        .bind(item.created_at.to_rfc3339())
        .bind(item.updated_at.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(item)
    }

    pub async fn list_memories(&self, query: Option<&str>) -> Result<Vec<MemoryItem>> {
        let rows = if let Some(q) = query.map(str::trim).filter(|s| !s.is_empty()) {
            let pat = format!("%{}%", q);
            sqlx::query(
                "SELECT * FROM memories WHERE title LIKE ?1 OR content LIKE ?1 ORDER BY updated_at DESC LIMIT 100",
            )
            .bind(pat)
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query("SELECT * FROM memories ORDER BY updated_at DESC LIMIT 100")
                .fetch_all(&self.pool)
                .await?
        };
        Ok(rows
            .into_iter()
            .map(|r| MemoryItem {
                id: r.get("id"),
                kind: r.get("kind"),
                title: r.get("title"),
                content: r.get("content"),
                source: r.get("source"),
                version: r.get("version"),
                created_at: parse_dt(r.get::<String, _>("created_at")),
                updated_at: parse_dt(r.get::<String, _>("updated_at")),
            })
            .collect())
    }

    pub async fn update_memory(
        &self,
        id: &str,
        title: Option<&str>,
        content: Option<&str>,
    ) -> Result<Option<MemoryItem>> {
        sqlx::query(
            r#"
            UPDATE memories
            SET title = COALESCE(?1, title),
                content = COALESCE(?2, content),
                version = version + 1,
                updated_at = ?3
            WHERE id = ?4
            "#,
        )
        .bind(title)
        .bind(content)
        .bind(Utc::now().to_rfc3339())
        .bind(id)
        .execute(&self.pool)
        .await?;
        let row = sqlx::query("SELECT * FROM memories WHERE id = ?1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| MemoryItem {
            id: r.get("id"),
            kind: r.get("kind"),
            title: r.get("title"),
            content: r.get("content"),
            source: r.get("source"),
            version: r.get("version"),
            created_at: parse_dt(r.get::<String, _>("created_at")),
            updated_at: parse_dt(r.get::<String, _>("updated_at")),
        }))
    }

    pub async fn delete_memory(&self, id: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM memories WHERE id = ?1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn ensure_authorized_folder(&self, path: &str, access: &str) -> Result<()> {
        sqlx::query(
            "INSERT OR IGNORE INTO authorized_folders (path, access, granted_at) VALUES (?1, ?2, ?3)",
        )
        .bind(path)
        .bind(access)
        .bind(Utc::now().to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn upsert_authorized_folder(&self, path: &str, access: &str) -> Result<()> {
        sqlx::query(
            "INSERT INTO authorized_folders (path, access, granted_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(path) DO UPDATE SET access = excluded.access",
        )
        .bind(path)
        .bind(access)
        .bind(Utc::now().to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn revoke_authorized_folder(&self, path: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM authorized_folders WHERE path = ?1")
            .bind(path)
            .execute(&self.pool)
            .await?;
        // Remove chunks belonging to the revoked folder.
        let prefix = format!("{}%", path);
        sqlx::query("DELETE FROM indexed_chunks WHERE source_path LIKE ?1")
            .bind(prefix)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn replace_chunks_for_source(
        &self,
        source_path: &str,
        sha256: &str,
        chunks: &[String],
    ) -> Result<usize> {
        sqlx::query("DELETE FROM indexed_chunks WHERE source_path = ?1")
            .bind(source_path)
            .execute(&self.pool)
            .await?;
        let now = Utc::now().to_rfc3339();
        for (i, text) in chunks.iter().enumerate() {
            sqlx::query(
                "INSERT INTO indexed_chunks (id, source_path, chunk_index, content, sha256, indexed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(source_path)
            .bind(i as i64)
            .bind(text)
            .bind(sha256)
            .bind(&now)
            .execute(&self.pool)
            .await?;
        }
        Ok(chunks.len())
    }

    pub async fn count_chunks(&self) -> Result<i64> {
        let row = sqlx::query("SELECT COUNT(*) as cnt FROM indexed_chunks")
            .fetch_one(&self.pool)
            .await?;
        Ok(row.get("cnt"))
    }

    /// Keyword TF scoring across indexed chunks (zero-RAM local retrieval).
    pub async fn search_chunks(&self, query: &str, limit: usize) -> Result<Vec<IndexedChunk>> {
        let terms: Vec<String> = query
            .to_lowercase()
            .split(|c: char| !c.is_alphanumeric())
            .filter(|t| t.len() >= 2)
            .map(str::to_string)
            .collect();
        if terms.is_empty() {
            let rows = sqlx::query("SELECT * FROM indexed_chunks ORDER BY indexed_at DESC LIMIT ?1")
                .bind(limit as i64)
                .fetch_all(&self.pool)
                .await?;
            return Ok(rows.into_iter().map(row_to_chunk).collect());
        }

        let rows = sqlx::query("SELECT * FROM indexed_chunks LIMIT 5000")
            .fetch_all(&self.pool)
            .await?;
        let mut scored: Vec<(usize, IndexedChunk)> = rows
            .into_iter()
            .map(row_to_chunk)
            .filter_map(|c| {
                let hay = format!("{} {}", c.source_path, c.content).to_lowercase();
                let mut score = 0usize;
                for t in &terms {
                    score += hay.matches(t.as_str()).count();
                }
                if score > 0 { Some((score, c)) } else { None }
            })
            .collect();
        scored.sort_by(|a, b| b.0.cmp(&a.0));
        Ok(scored.into_iter().take(limit).map(|(_, c)| c).collect())
    }

    pub async fn save_research_report(&self, report: &ResearchReport) -> Result<()> {
        sqlx::query(
            "INSERT INTO research_reports (id, source, question, excerpt_chars, summary, model_used, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .bind(&report.id)
        .bind(&report.source)
        .bind(&report.question)
        .bind(report.excerpt_chars as i64)
        .bind(&report.summary)
        .bind(&report.model_used)
        .bind(report.created_at.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_research_reports(&self) -> Result<Vec<ResearchReport>> {
        let rows = sqlx::query("SELECT * FROM research_reports ORDER BY created_at DESC LIMIT 30")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let chars: i64 = r.get("excerpt_chars");
                ResearchReport {
                    id: r.get("id"),
                    source: r.get("source"),
                    question: r.get("question"),
                    excerpt_chars: chars.max(0) as usize,
                    summary: r.get("summary"),
                    model_used: r.get("model_used"),
                    created_at: parse_dt(r.get::<String, _>("created_at")),
                }
            })
            .collect())
    }

    pub async fn create_conversation(&self, title: &str, model: &str) -> Result<ConversationSummary> {
        let now = Utc::now();
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO conversations (id, title, model, summary, created_at, updated_at) VALUES (?1, ?2, ?3, NULL, ?4, ?5)",
        )
        .bind(&id)
        .bind(title)
        .bind(model)
        .bind(now.to_rfc3339())
        .bind(now.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(ConversationSummary {
            id,
            title: title.to_string(),
            model: model.to_string(),
            summary: None,
            message_count: 0,
            created_at: now,
            updated_at: now,
        })
    }

    pub async fn list_conversations(&self) -> Result<Vec<ConversationSummary>> {
        let rows = sqlx::query(
            r#"
            SELECT c.id, c.title, c.model, c.summary, c.created_at, c.updated_at,
                   COUNT(m.id) AS message_count
            FROM conversations c
            LEFT JOIN chat_messages m ON m.conversation_id = c.id
            GROUP BY c.id
            ORDER BY c.updated_at DESC
            LIMIT 50
            "#,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| ConversationSummary {
                id: r.get("id"),
                title: r.get("title"),
                model: r.get("model"),
                summary: r.get("summary"),
                message_count: r.get("message_count"),
                created_at: parse_dt(r.get::<String, _>("created_at")),
                updated_at: parse_dt(r.get::<String, _>("updated_at")),
            })
            .collect())
    }

    pub async fn update_conversation_meta(
        &self,
        id: &str,
        title: Option<&str>,
        summary: Option<&str>,
        model: Option<&str>,
    ) -> Result<()> {
        sqlx::query(
            r#"
            UPDATE conversations
            SET title = COALESCE(?1, title),
                summary = COALESCE(?2, summary),
                model = COALESCE(?3, model),
                updated_at = ?4
            WHERE id = ?5
            "#,
        )
        .bind(title)
        .bind(summary)
        .bind(model)
        .bind(Utc::now().to_rfc3339())
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn delete_conversation(&self, id: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM conversations WHERE id = ?1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn add_chat_message(
        &self,
        conversation_id: &str,
        role: &str,
        content: &str,
        model_used: Option<&str>,
        latency_ms: Option<u64>,
        sources: &[String],
    ) -> Result<ChatMessage> {
        let now = Utc::now();
        let id = Uuid::new_v4().to_string();
        let sources_json = format!(
            "[{}]",
            sources
                .iter()
                .map(|s| format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"")))
                .collect::<Vec<_>>()
                .join(",")
        );
        sqlx::query(
            "INSERT INTO chat_messages (id, conversation_id, role, content, model_used, latency_ms, sources_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )
        .bind(&id)
        .bind(conversation_id)
        .bind(role)
        .bind(content)
        .bind(model_used)
        .bind(latency_ms.map(|v| v as i64))
        .bind(&sources_json)
        .bind(now.to_rfc3339())
        .execute(&self.pool)
        .await?;
        sqlx::query("UPDATE conversations SET updated_at = ?1 WHERE id = ?2")
            .bind(now.to_rfc3339())
            .bind(conversation_id)
            .execute(&self.pool)
            .await?;
        Ok(ChatMessage {
            id,
            conversation_id: conversation_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            model_used: model_used.map(str::to_string),
            latency_ms,
            sources: sources.to_vec(),
            created_at: now,
        })
    }

    pub async fn list_chat_messages(&self, conversation_id: &str) -> Result<Vec<ChatMessage>> {
        let rows = sqlx::query(
            "SELECT * FROM chat_messages WHERE conversation_id = ?1 ORDER BY created_at ASC LIMIT 200",
        )
        .bind(conversation_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let lat: Option<i64> = r.get("latency_ms");
                let sj: String = r.get("sources_json");
                let sources: Vec<String> = parse_simple_string_array(&sj);
                ChatMessage {
                    id: r.get("id"),
                    conversation_id: r.get("conversation_id"),
                    role: r.get("role"),
                    content: r.get("content"),
                    model_used: r.get("model_used"),
                    latency_ms: lat.map(|v| v.max(0) as u64),
                    sources,
                    created_at: parse_dt(r.get::<String, _>("created_at")),
                }
            })
            .collect())
    }

    pub async fn save_terminal_entry(&self, entry: &TerminalEntry) -> Result<()> {
        sqlx::query(
            r#"
            INSERT INTO terminal_logs (id, command, cwd, mode, status, stdout, stderr, exit_code, duration_ms, task_id, shell, session_id, created_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            ON CONFLICT(id) DO UPDATE SET
                status = excluded.status,
                stdout = excluded.stdout,
                stderr = excluded.stderr,
                exit_code = excluded.exit_code,
                duration_ms = excluded.duration_ms
            "#,
        )
        .bind(&entry.id)
        .bind(&entry.command)
        .bind(&entry.cwd)
        .bind(&entry.mode)
        .bind(&entry.status)
        .bind(&entry.stdout)
        .bind(&entry.stderr)
        .bind(entry.exit_code.map(|c| c as i64))
        .bind(entry.duration_ms as i64)
        .bind(&entry.task_id)
        .bind(&entry.shell)
        .bind(&entry.session_id)
        .bind(entry.created_at.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_terminal_entries(&self, limit: i64) -> Result<Vec<TerminalEntry>> {
        let rows = sqlx::query("SELECT * FROM terminal_logs ORDER BY created_at DESC LIMIT ?1")
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let ec: Option<i64> = r.get("exit_code");
                let dur: i64 = r.get("duration_ms");
                TerminalEntry {
                    id: r.get("id"),
                    command: r.get("command"),
                    cwd: r.get("cwd"),
                    mode: r.get("mode"),
                    status: r.get("status"),
                    stdout: r.get("stdout"),
                    stderr: r.get("stderr"),
                    exit_code: ec.map(|v| v as i32),
                    duration_ms: dur.max(0) as u64,
                    task_id: r.get("task_id"),
                    shell: r.try_get("shell").ok().flatten(),
                    session_id: r.try_get("session_id").ok().flatten(),
                    created_at: parse_dt(r.get::<String, _>("created_at")),
                }
            })
            .collect())
    }

    pub async fn find_terminal_entry_by_task(&self, task_id: &str) -> Result<Option<TerminalEntry>> {
        let row = sqlx::query("SELECT * FROM terminal_logs WHERE task_id = ?1 LIMIT 1")
            .bind(task_id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| {
            let ec: Option<i64> = r.get("exit_code");
            let dur: i64 = r.get("duration_ms");
            TerminalEntry {
                id: r.get("id"),
                command: r.get("command"),
                cwd: r.get("cwd"),
                mode: r.get("mode"),
                status: r.get("status"),
                stdout: r.get("stdout"),
                stderr: r.get("stderr"),
                exit_code: ec.map(|v| v as i32),
                duration_ms: dur.max(0) as u64,
                task_id: r.get("task_id"),
                shell: r.try_get("shell").ok().flatten(),
                session_id: r.try_get("session_id").ok().flatten(),
                created_at: parse_dt(r.get::<String, _>("created_at")),
            }
        }))
    }

    pub async fn save_alias(&self, name: &str, expansion: &str) -> Result<VclAlias> {
        let now = Utc::now();
        sqlx::query(
            r#"
            INSERT INTO vcl_aliases (name, expansion, created_at)
            VALUES (?1, ?2, ?3)
            ON CONFLICT(name) DO UPDATE SET expansion = excluded.expansion, created_at = excluded.created_at
            "#,
        )
        .bind(name)
        .bind(expansion)
        .bind(now.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(VclAlias {
            name: name.to_string(),
            expansion: expansion.to_string(),
            created_at: now,
        })
    }

    pub async fn list_aliases(&self) -> Result<Vec<VclAlias>> {
        let rows = sqlx::query("SELECT * FROM vcl_aliases ORDER BY name ASC")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| VclAlias {
                name: r.get("name"),
                expansion: r.get("expansion"),
                created_at: parse_dt(r.get::<String, _>("created_at")),
            })
            .collect())
    }

    pub async fn delete_alias(&self, name: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM vcl_aliases WHERE name = ?1")
            .bind(name)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn upsert_workflow(&self, wf: &WorkflowDefinition) -> Result<()> {
        sqlx::query(
            r#"
            INSERT INTO workflow_registry (
                id, name, description, category, version, execution_path, trigger_type,
                input_schema_json, output_schema_json, required_permission, requires_approval,
                timeout_secs, max_retries, idempotent, enabled, tested, archived,
                endpoint_or_handler, n8n_template_json, created_at, updated_at
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                category = excluded.category,
                version = excluded.version,
                execution_path = excluded.execution_path,
                trigger_type = excluded.trigger_type,
                input_schema_json = excluded.input_schema_json,
                output_schema_json = excluded.output_schema_json,
                required_permission = excluded.required_permission,
                requires_approval = excluded.requires_approval,
                timeout_secs = excluded.timeout_secs,
                max_retries = excluded.max_retries,
                idempotent = excluded.idempotent,
                enabled = excluded.enabled,
                tested = excluded.tested,
                archived = excluded.archived,
                endpoint_or_handler = excluded.endpoint_or_handler,
                n8n_template_json = excluded.n8n_template_json,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(&wf.id)
        .bind(&wf.name)
        .bind(&wf.description)
        .bind(&wf.category)
        .bind(&wf.version)
        .bind(&wf.execution_path)
        .bind(&wf.trigger_type)
        .bind(&wf.input_schema_json)
        .bind(&wf.output_schema_json)
        .bind(&wf.required_permission)
        .bind(if wf.requires_approval { 1i64 } else { 0i64 })
        .bind(wf.timeout_secs as i64)
        .bind(wf.max_retries as i64)
        .bind(if wf.idempotent { 1i64 } else { 0i64 })
        .bind(if wf.enabled { 1i64 } else { 0i64 })
        .bind(if wf.tested { 1i64 } else { 0i64 })
        .bind(if wf.archived { 1i64 } else { 0i64 })
        .bind(&wf.endpoint_or_handler)
        .bind(&wf.n8n_template_json)
        .bind(wf.created_at.to_rfc3339())
        .bind(wf.updated_at.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn seed_workflow_if_missing(&self, wf: &WorkflowDefinition) -> Result<()> {
        let exists: Option<String> = sqlx::query_scalar("SELECT id FROM workflow_registry WHERE id = ?1")
            .bind(&wf.id)
            .fetch_optional(&self.pool)
            .await?;
        if exists.is_none() {
            self.upsert_workflow(wf).await?;
        }
        Ok(())
    }

    pub async fn list_workflows(&self, include_archived: bool) -> Result<Vec<WorkflowDefinition>> {
        let rows = if include_archived {
            sqlx::query("SELECT * FROM workflow_registry ORDER BY category ASC, name ASC")
                .fetch_all(&self.pool)
                .await?
        } else {
            sqlx::query("SELECT * FROM workflow_registry WHERE archived = 0 ORDER BY category ASC, name ASC")
                .fetch_all(&self.pool)
                .await?
        };
        Ok(rows.into_iter().map(row_to_workflow).collect())
    }

    pub async fn get_workflow(&self, id: &str) -> Result<Option<WorkflowDefinition>> {
        let row = sqlx::query("SELECT * FROM workflow_registry WHERE id = ?1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(row_to_workflow))
    }

    pub async fn set_workflow_enabled(&self, id: &str, enabled: bool) -> Result<bool> {
        let res = sqlx::query("UPDATE workflow_registry SET enabled = ?1, updated_at = ?2 WHERE id = ?3")
            .bind(if enabled { 1i64 } else { 0i64 })
            .bind(Utc::now().to_rfc3339())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn set_workflow_tested(&self, id: &str, tested: bool) -> Result<()> {
        sqlx::query("UPDATE workflow_registry SET tested = ?1, updated_at = ?2 WHERE id = ?3")
            .bind(if tested { 1i64 } else { 0i64 })
            .bind(Utc::now().to_rfc3339())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn archive_workflow(&self, id: &str, archived: bool) -> Result<bool> {
        let res = sqlx::query("UPDATE workflow_registry SET archived = ?1, enabled = CASE WHEN ?1 = 1 THEN 0 ELSE enabled END, updated_at = ?2 WHERE id = ?3")
            .bind(if archived { 1i64 } else { 0i64 })
            .bind(Utc::now().to_rfc3339())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn save_execution(&self, ex: &WorkflowExecution) -> Result<()> {
        sqlx::query(
            r#"
            INSERT INTO workflow_executions (
                id, workflow_id, workflow_version, request_text, normalized_task, idempotency_key,
                path_used, stage, status, input_json, output_json, validation_ok, validation_note,
                artifact_id, persistence_ok, persistence_error, retry_count, duration_ms,
                error_class, error_message, approval_id, started_at, finished_at
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23)
            ON CONFLICT(id) DO UPDATE SET
                stage = excluded.stage,
                status = excluded.status,
                output_json = excluded.output_json,
                validation_ok = excluded.validation_ok,
                validation_note = excluded.validation_note,
                artifact_id = excluded.artifact_id,
                persistence_ok = excluded.persistence_ok,
                persistence_error = excluded.persistence_error,
                retry_count = excluded.retry_count,
                duration_ms = excluded.duration_ms,
                error_class = excluded.error_class,
                error_message = excluded.error_message,
                approval_id = excluded.approval_id,
                finished_at = excluded.finished_at
            "#,
        )
        .bind(&ex.id)
        .bind(&ex.workflow_id)
        .bind(&ex.workflow_version)
        .bind(&ex.request_text)
        .bind(&ex.normalized_task)
        .bind(&ex.idempotency_key)
        .bind(&ex.path_used)
        .bind(&ex.stage)
        .bind(&ex.status)
        .bind(&ex.input_json)
        .bind(&ex.output_json)
        .bind(if ex.validation_ok { 1i64 } else { 0i64 })
        .bind(&ex.validation_note)
        .bind(&ex.artifact_id)
        .bind(if ex.persistence_ok { 1i64 } else { 0i64 })
        .bind(&ex.persistence_error)
        .bind(ex.retry_count as i64)
        .bind(ex.duration_ms as i64)
        .bind(&ex.error_class)
        .bind(&ex.error_message)
        .bind(&ex.approval_id)
        .bind(ex.started_at.to_rfc3339())
        .bind(ex.finished_at.map(|d| d.to_rfc3339()))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn find_execution_by_idempotency(&self, key: &str) -> Result<Option<WorkflowExecution>> {
        let row = sqlx::query(
            "SELECT * FROM workflow_executions WHERE idempotency_key = ?1 AND status IN ('COMPLETED','RUNNING','REQUIRES_APPROVAL') ORDER BY started_at DESC LIMIT 1",
        )
        .bind(key)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(row_to_execution))
    }

    pub async fn find_execution_by_approval(&self, approval_id: &str) -> Result<Option<WorkflowExecution>> {
        let row = sqlx::query("SELECT * FROM workflow_executions WHERE approval_id = ?1 LIMIT 1")
            .bind(approval_id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(row_to_execution))
    }

    pub async fn list_executions(&self, limit: i64) -> Result<Vec<WorkflowExecution>> {
        let rows = sqlx::query("SELECT * FROM workflow_executions ORDER BY started_at DESC LIMIT ?1")
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().map(row_to_execution).collect())
    }

    pub async fn get_execution(&self, id: &str) -> Result<Option<WorkflowExecution>> {
        let row = sqlx::query("SELECT * FROM workflow_executions WHERE id = ?1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(row_to_execution))
    }

    pub async fn save_artifact(&self, art: &AutomationArtifact) -> Result<()> {
        sqlx::query(
            r#"
            INSERT INTO automation_artifacts (
                id, execution_id, workflow_id, title, content_type, file_path, sha256,
                size_bytes, version, preview, created_at
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
            "#,
        )
        .bind(&art.id)
        .bind(&art.execution_id)
        .bind(&art.workflow_id)
        .bind(&art.title)
        .bind(&art.content_type)
        .bind(&art.file_path)
        .bind(&art.sha256)
        .bind(art.size_bytes as i64)
        .bind(art.version)
        .bind(&art.preview)
        .bind(art.created_at.to_rfc3339())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_artifacts(&self, limit: i64) -> Result<Vec<AutomationArtifact>> {
        let rows = sqlx::query("SELECT * FROM automation_artifacts ORDER BY created_at DESC LIMIT ?1")
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().map(row_to_artifact).collect())
    }

    pub async fn get_artifact(&self, id: &str) -> Result<Option<AutomationArtifact>> {
        let row = sqlx::query("SELECT * FROM automation_artifacts WHERE id = ?1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(row_to_artifact))
    }

    pub async fn automation_analytics(&self) -> Result<AutomationAnalytics> {
        let total_workflows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_registry WHERE archived = 0").fetch_one(&self.pool).await?;
        let active_workflows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_registry WHERE archived = 0 AND enabled = 1").fetch_one(&self.pool).await?;
        let total_executions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_executions").fetch_one(&self.pool).await?;
        let completed_executions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_executions WHERE status = 'COMPLETED'").fetch_one(&self.pool).await?;
        let failed_executions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_executions WHERE status IN ('FAILED','TIMED_OUT')").fetch_one(&self.pool).await?;
        let cancelled_executions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_executions WHERE status = 'CANCELLED'").fetch_one(&self.pool).await?;
        let pending_approvals: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_executions WHERE status = 'REQUIRES_APPROVAL'").fetch_one(&self.pool).await?;
        let total_artifacts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM automation_artifacts").fetch_one(&self.pool).await?;
        let durations: Vec<i64> = sqlx::query_scalar("SELECT duration_ms FROM workflow_executions WHERE status = 'COMPLETED' ORDER BY duration_ms ASC").fetch_all(&self.pool).await?;
        let avg_duration_ms = if durations.is_empty() {
            0.0
        } else {
            durations.iter().sum::<i64>() as f64 / durations.len() as f64
        };
        let p95_duration_ms = if durations.is_empty() {
            0
        } else {
            let idx = ((durations.len() as f64 * 0.95).ceil() as usize).saturating_sub(1).min(durations.len() - 1);
            durations[idx].max(0) as u64
        };
        Ok(AutomationAnalytics {
            total_workflows,
            active_workflows,
            total_executions,
            completed_executions,
            failed_executions,
            cancelled_executions,
            pending_approvals,
            total_artifacts,
            avg_duration_ms,
            p95_duration_ms,
        })
    }

    pub async fn list_authorized_folders(&self) -> Result<Vec<AuthorizedFolder>> {
        let rows = sqlx::query("SELECT * FROM authorized_folders ORDER BY path ASC")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| AuthorizedFolder {
                path: r.get("path"),
                access: r.get("access"),
                granted_at: parse_dt(r.get::<String, _>("granted_at")),
            })
            .collect())
    }

    pub async fn log_audit(&self, actor: &str, action: &str, target: &str, decision: &str) -> Result<()> {
        sqlx::query(
            "INSERT INTO audit_logs (id, timestamp, actor, action, target, decision) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(Utc::now().to_rfc3339())
        .bind(actor)
        .bind(action)
        .bind(target)
        .bind(decision)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_audit_logs(&self) -> Result<Vec<AuditEntry>> {
        let rows = sqlx::query("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 100")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| AuditEntry {
                id: r.get("id"),
                timestamp: parse_dt(r.get::<String, _>("timestamp")),
                actor: r.get("actor"),
                action: r.get("action"),
                target: r.get("target"),
                decision: r.get("decision"),
            })
            .collect())
    }
}

fn parse_simple_string_array(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.len() <= 2 || !trimmed.starts_with('[') || !trimmed.ends_with(']') {
        return vec![];
    }
    trimmed[1..trimmed.len() - 1]
        .split("\",\"")
        .map(|s| s.trim_matches('"').replace("\\\\", "\\").replace("\\\"", "\""))
        .filter(|s| !s.is_empty())
        .collect()
}

fn parse_dt(s: String) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(&s)
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now())
}

fn row_to_chunk(r: sqlx::sqlite::SqliteRow) -> IndexedChunk {
    IndexedChunk {
        id: r.get("id"),
        source_path: r.get("source_path"),
        chunk_index: r.get("chunk_index"),
        content: r.get("content"),
        sha256: r.get("sha256"),
        indexed_at: parse_dt(r.get::<String, _>("indexed_at")),
    }
}

fn row_to_workflow(r: sqlx::sqlite::SqliteRow) -> WorkflowDefinition {
    let req_ap: i64 = r.get("requires_approval");
    let idem: i64 = r.get("idempotent");
    let en: i64 = r.get("enabled");
    let ts: i64 = r.get("tested");
    let arch: i64 = r.get("archived");
    WorkflowDefinition {
        id: r.get("id"),
        name: r.get("name"),
        description: r.get("description"),
        category: r.get("category"),
        version: r.get("version"),
        execution_path: r.get("execution_path"),
        trigger_type: r.get("trigger_type"),
        input_schema_json: r.get("input_schema_json"),
        output_schema_json: r.get("output_schema_json"),
        required_permission: r.get("required_permission"),
        requires_approval: req_ap != 0,
        timeout_secs: r.get::<i64, _>("timeout_secs").max(1) as u64,
        max_retries: r.get::<i64, _>("max_retries").max(0) as u32,
        idempotent: idem != 0,
        enabled: en != 0,
        tested: ts != 0,
        archived: arch != 0,
        endpoint_or_handler: r.get("endpoint_or_handler"),
        n8n_template_json: r.try_get("n8n_template_json").ok().flatten(),
        created_at: parse_dt(r.get::<String, _>("created_at")),
        updated_at: parse_dt(r.get::<String, _>("updated_at")),
    }
}

fn row_to_execution(r: sqlx::sqlite::SqliteRow) -> WorkflowExecution {
    let v_ok: i64 = r.get("validation_ok");
    let p_ok: i64 = r.get("persistence_ok");
    let fin: Option<String> = r.try_get("finished_at").ok().flatten();
    WorkflowExecution {
        id: r.get("id"),
        workflow_id: r.get("workflow_id"),
        workflow_version: r.get("workflow_version"),
        request_text: r.get("request_text"),
        normalized_task: r.get("normalized_task"),
        idempotency_key: r.try_get("idempotency_key").ok().flatten(),
        path_used: r.get("path_used"),
        stage: r.get("stage"),
        status: r.get("status"),
        input_json: r.get("input_json"),
        output_json: r.try_get("output_json").ok().flatten(),
        validation_ok: v_ok != 0,
        validation_note: r.try_get("validation_note").ok().flatten(),
        artifact_id: r.try_get("artifact_id").ok().flatten(),
        persistence_ok: p_ok != 0,
        persistence_error: r.try_get("persistence_error").ok().flatten(),
        retry_count: r.get::<i64, _>("retry_count").max(0) as u32,
        duration_ms: r.get::<i64, _>("duration_ms").max(0) as u64,
        error_class: r.try_get("error_class").ok().flatten(),
        error_message: r.try_get("error_message").ok().flatten(),
        approval_id: r.try_get("approval_id").ok().flatten(),
        started_at: parse_dt(r.get::<String, _>("started_at")),
        finished_at: fin.map(parse_dt),
    }
}

fn row_to_artifact(r: sqlx::sqlite::SqliteRow) -> AutomationArtifact {
    AutomationArtifact {
        id: r.get("id"),
        execution_id: r.get("execution_id"),
        workflow_id: r.get("workflow_id"),
        title: r.get("title"),
        content_type: r.get("content_type"),
        file_path: r.get("file_path"),
        sha256: r.get("sha256"),
        size_bytes: r.get::<i64, _>("size_bytes").max(0) as u64,
        version: r.get("version"),
        preview: r.get("preview"),
        created_at: parse_dt(r.get::<String, _>("created_at")),
    }
}

fn row_to_task(r: sqlx::sqlite::SqliteRow, events: Vec<TimelineEvent>) -> TaskRecord {
    let req_ap: i64 = r.get("requires_approval");
    TaskRecord {
        id: r.get("id"),
        user_id: r.get("user_id"),
        prompt: r.get("prompt"),
        intent: r.get("intent"),
        model_used: r.get("model_used"),
        state: TaskState::from_db(r.get::<String, _>("state").as_str()),
        output: r.get("output"),
        error: r.get("error"),
        requires_approval: req_ap != 0,
        permission_scope: r.get("permission_scope"),
        created_at: parse_dt(r.get::<String, _>("created_at")),
        updated_at: parse_dt(r.get::<String, _>("updated_at")),
        events,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sqlite_round_trip_memory_and_audit() {
        let store = Storage::open("sqlite::memory:").await.unwrap();
        assert!(store.ping().await);

        let m = store
            .create_memory("semantic", "Test", "VINCE local memory", "unit-test")
            .await
            .unwrap();
        let found = store.list_memories(Some("VINCE")).await.unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, m.id);
        assert!(store.delete_memory(&m.id).await.unwrap());
        assert!(store.list_memories(None).await.unwrap().is_empty());

        store.log_audit("test", "check", "memory", "ALLOWED").await.unwrap();
        assert_eq!(store.list_audit_logs().await.unwrap().len(), 1);

        let m2 = store.create_memory("semantic", "V1", "First draft", "test").await.unwrap();
        let updated = store.update_memory(&m2.id, Some("V2"), None).await.unwrap().unwrap();
        assert_eq!(updated.version, 2);
        assert_eq!(updated.title, "V2");

        let stored_chunks = store
            .replace_chunks_for_source("study/diode.md", "abc123", &["Zener diode regulates voltage".into()])
            .await
            .unwrap();
        assert_eq!(stored_chunks, 1);
        let hits = store.search_chunks("zener", 5).await.unwrap();
        assert_eq!(hits.len(), 1);
        assert!(hits[0].content.contains("Zener"));

        // SEC-01 regression test: deciding an approval twice must return None on replay.
        let now = Utc::now();
        let task = TaskRecord {
            id: "t-replay".into(),
            user_id: "u".into(),
            prompt: "test".into(),
            intent: "test".into(),
            model_used: None,
            state: TaskState::WaitingForApproval,
            output: None,
            error: None,
            requires_approval: true,
            permission_scope: "test".into(),
            created_at: now,
            updated_at: now,
            events: vec![],
        };
        store.insert_task(&task).await.unwrap();
        let ap = ApprovalItem {
            id: "ap-replay".into(),
            task_id: "t-replay".into(),
            action: "test".into(),
            scope: "test".into(),
            reason: "test".into(),
            risk: "high".into(),
            created_at: now,
            status: "PENDING".into(),
        };
        store.insert_approval(&ap).await.unwrap();
        assert_eq!(store.decide_approval("ap-replay", "DENIED").await.unwrap().unwrap().status, "DENIED");
        assert!(store.decide_approval("ap-replay", "APPROVED").await.unwrap().is_none());

        // Conversation + messages round-trip
        let conv = store.create_conversation("Study Chat", "qwen3.5:2b").await.unwrap();
        let m_user = store
            .add_chat_message(&conv.id, "user", "Explain diodes", None, None, &[])
            .await
            .unwrap();
        let m_ai = store
            .add_chat_message(
                &conv.id,
                "assistant",
                "Diodes allow current one way.",
                Some("qwen3.5:2b"),
                Some(420),
                &["notes.md".into()],
            )
            .await
            .unwrap();
        assert_eq!(m_user.role, "user");
        assert_eq!(m_ai.latency_ms, Some(420));
        assert_eq!(m_ai.sources, vec!["notes.md"]);
        assert_eq!(store.list_chat_messages(&conv.id).await.unwrap().len(), 2);
        assert_eq!(store.list_conversations().await.unwrap()[0].message_count, 2);
    }
}
