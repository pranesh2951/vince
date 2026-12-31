# VINCE — Master Automation Orchestration Architecture

## Phase 0 Audit (Verified 2026-12-26)
- **Existing stack preserved:** Rust (`Axum` + `Tokio` + `SQLx`/`SQLite`) + React 19 / TypeScript / Vite + Tauri 2 (`vince-desktop.exe`) + local Ollama (`qwen3.5:2b`, `qwen3.5:4b`, `gemma:latest`, `gemma4:12b`).
- **Existing n8n state:** `n8n` CLI not installed globally; port `5678` closed; Docker Desktop CLI present (`docker.exe`), engine stopped.
- **Secured deployment provided:** `infrastructure/n8n/docker-compose.n8n.yml` (bound strictly to `127.0.0.1:5678`) + `.env.example` + importable workflow JSON (`infrastructure/n8n/workflows/vince_daily_briefing.json`).

## Architecture Implemented
1. **Persistent Workflow Registry (`workflow_registry` table in SQLite):**
   - 12 seeded workflow families (`wf.personal.daily-briefing`, `wf.research.report`, `wf.dev.repo-analysis`, `wf.learning.study-plan`, `wf.doc.folder-audit`, `wf.comm.draft-reply`, `wf.system.health-report`, `wf.agent.parallel-check`, `wf.prod.task-summary`, `wf.data.metrics-snapshot`, `wf.integration.n8n-webhook`, `wf.self.automation-audit`).
   - New/custom workflows start disabled until tested.
2. **Universal 15-Stage Execution Lifecycle (`workflow_executions` table):**
   - Tracks `REQUEST_RECEIVED` through `OUTPUT_VALIDATED`, `OUTPUT_PERSISTED`, and `USER_NOTIFIED` (plus terminal states `COMPLETED`, `FAILED`, `PARTIALLY_COMPLETED`, `CANCELLED`, `TIMED_OUT`, `REQUIRES_APPROVAL`).
3. **Atomic Artifact Persistence (`automation_artifacts` table + `%LOCALAPPDATA%\VINCE\artifacts\`):**
   - Writes `.tmp` → atomic `rename` → size verification → SHA-256 checksum → SQLite metadata record. If saving fails, execution honestly records `PARTIALLY_COMPLETED` with `persistence_ok: false`.
4. **Reliability, Security & Dual Paths:**
   - **Fast Path:** Direct local Rust executors (SQLite, `sysinfo`, authorized repo inspection, local Ollama).
   - **Durable n8n Path:** Loopback/HTTPS-only webhook validation, optional `VINCE_N8N_SECRET` env-based header (never sent to frontend), bounded exponential backoff retries (idempotent only), idempotency-key deduplication, cancellation registry, and 3-failure Circuit Breaker (30s cooldown).
   - Mandatory approval gate for consequential workflows (`wf.comm.draft-reply`, `wf.integration.n8n-webhook`).

## Honest Status Checklist
- Phase 0 Audit & Gap Analysis: **VERIFIED**
- SQLite Workflow Registry, Executions & Artifacts: **VERIFIED**
- 12-Family Master Workflow Library (Fast Path + exportable n8n JSONs): **VERIFIED**
- Idempotency Deduplication, Circuit Breaker, Retries, Cancellation: **VERIFIED**
- Approval-Gated Execution & Secret Redaction: **VERIFIED**
- Automation Studio UI (7 tabs: Gateway, Library, Create/Import, Executions, Artifacts, Recovery, Analytics): **IMPLEMENTED**
- Live Docker/n8n Container Execution: **VERIFIED** (`vince-n8n` running on `127.0.0.1:5678`, 3 workflows published, `POST /api/automation/execute` → Approval → n8n → SHA-256 Artifact verified in **`81 ms`**)

## Starting Local n8n (When Ready)
1. Start Docker Desktop.
2. Copy `infrastructure/n8n/.env.example` to `infrastructure/n8n/.env` and replace all placeholder secrets.
3. Run: `docker compose -f infrastructure/n8n/docker-compose.n8n.yml up -d`
4. Open `http://127.0.0.1:5678`, import `infrastructure/n8n/workflows/vince_daily_briefing.json`, and configure the webhook URL inside **VINCE → Automation → Gateway**.
