# VINCE — API Contracts (`http://127.0.0.1:8787`)

All 23 HTTP endpoints (18 routes) are registered in `crates/vince-core/src/lib.rs` (`run_server`) and bound exclusively to `127.0.0.1:8787`.

> **Version Note:** `GET /api/health` reports `backend_version` from `CARGO_PKG_VERSION` (`"0.1.0"` in `Cargo.toml`), whereas the Tauri 2 desktop bundle (`apps/desktop/src-tauri/tauri.conf.json`) carries `"version": "0.2.0"`.

## Endpoint Index

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Live Rust core health, SQLite ping, real CPU/RAM/disk telemetry, Ollama availability, model list, honest capability statuses. |
| `GET` | `/api/tasks` | List up to 50 recent tasks with their ordered `events` timeline. |
| `POST` | `/api/tasks` | Submit task `{ prompt, model?, attachment_names? }`. Returns `202 Accepted` with created `TaskRecord`. High-risk requests pause in `WAITING_FOR_APPROVAL`. |
| `POST` | `/api/tasks/:id/cancel` | Signals active cancellation watch channel and marks task `CANCELLED`. |
| `GET` | `/api/approvals` | List approval requests (`PENDING`, `APPROVED`, `DENIED`). |
| `POST` | `/api/approvals/:id/decide` | `{ approved: boolean }`. Approving resumes execution via local inference (or runs `sorter.apply` synchronously when `scope == "filesystem.organize"`); denying marks task `CANCELLED`. |
| `GET` | `/api/memory?q=` | List or search local SQLite memories (`working`, `episodic`, `semantic`). |
| `POST` | `/api/memory` | Create memory `{ kind, title, content, source }` (secret-redacted). Returns `201 Created`. |
| `PATCH` | `/api/memory/:id` | Edit memory title/content and increment `version`. |
| `DELETE` | `/api/memory/:id` | Delete a stored memory entry by ID. |
| `POST` | `/api/memory/index` | Index authorized folders into `indexed_chunks` (skips sensitive files). |
| `GET` | `/api/memory/search?q=` | Keyword-TF ranked RAG search across `indexed_chunks` with provenance. |
| `GET` | `/api/security/folders` | List explicitly authorized allowlist folders. |
| `POST` | `/api/security/folders` | Grant folder `{ path, access }` (blocks root drives & Windows system dirs). |
| `DELETE` | `/api/security/folders` | Revoke folder `{ path }` and purge its indexed chunks. |
| `GET` | `/api/security/audit` | List recent security and tool audit log entries. |
| `GET` | `/api/tools` | List allowlisted local tools (`laptop.sysinfo`, `phone.m17_status`, `sorter.preview`, `sorter.apply`). |
| `POST` | `/api/tools/:id/run` | Run safe tool directly (`200 OK`), or pause `sorter.apply` in `WAITING_FOR_APPROVAL` (`202 Accepted`). |
| `POST` | `/api/learning/quiz` | Generate grounded explanation or 3-question quiz via local Ollama + RAG notes. |
| `GET` | `/api/research/reports` | List persisted research reports. |
| `POST` | `/api/research/analyze` | Analyze SSRF-safe public HTTP(S) URL or pasted text via local Ollama (untrusted fenced). |
| `POST` | `/api/multimodal/analyze` | Analyze a base64-encoded local image (`image/*`, `.png`, `.jpg`, `.jpeg`, `.webp`) via Ollama vision or plain-text/code document via Ollama text inference. |
| `GET` | `/api/voice/status` | Report real availability of local `whisper` / `whisper-cli` / `piper` binaries + browser PTT. |
| `POST` | `/api/terminal/run` | Execute a command in the inbuilt two-way terminal (`{ command, cwd?, elevated, shell?, session_id?, timeout_secs? }`). Tracks real OS PIDs with timeout/cancellation and redacts secrets before SQLite persistence. Safe normal commands run silently (`200 OK`); destructive (`terminal.exec`) and all elevated (`terminal.admin`) commands pause in `WAITING_FOR_APPROVAL` (`202 Accepted`) and launch Windows UAC (`Start-Process -Verb RunAs`) only after human approval. |
| `GET` | `/api/terminal/history` | List up to 40 persisted terminal runs (`stdout`, `stderr`, `exit_code`, `duration_ms`, `mode`, `shell`, `session_id`, `status`) from SQLite `terminal_logs`. |
| `GET` | `/api/terminal/shells` | Probe real host OS shells (`pwsh`, `powershell`, `cmd`, and `wsl:*` distributions). |
| `GET` | `/api/terminal/processes` | List currently running tracked terminal child processes (`pid`, `shell`, `cwd`, `elapsed_ms`, `status`). |
| `POST` | `/api/terminal/processes/:id/kill` | Terminate an active tracked terminal OS process tree (`taskkill /T /F` on Windows). |
| `POST` | `/api/terminal/ai-suggest` | Local Ollama command suggestion & error diagnosis preview (`{ prompt, cwd?, shell?, last_error?, model? }`). Never executes automatically. |
| `POST` | `/api/vcl/execute` | Dedicated VINCE Command Language interpreter (`v help`, `v status`, `v model list`, `v task list`, `v system health`, `v shell list`, `v proc list`, `v memory find`, `v dev inspect`, `v research`, `v ask`, `v history`, `v pipeline list/run`, `v alias list/set/rm`). Never falls through to arbitrary shell execution. |
| `GET/POST/DELETE` | `/api/vcl/aliases` (`/:name`) | Persist and manage VCL command aliases in SQLite `vcl_aliases`. |
| `GET` | `/api/vcl/pipelines` | List built-in safe VCL pipelines (`project-check`, `system-audit`, `workspace-health`). |
| `POST` | `/api/developer/detect` | Detect real project toolchain, manifests, build/test commands, and git status in an authorized folder. |
| `GET` | `/api/events` | Real-time **Server-Sent Events (SSE)** stream emitting `AuraEvent` JSON frames (`event: aura`) driving the Aura Core live state machine. |

---

## Detailed Contract: `POST /api/multimodal/analyze`

Implemented by `analyze_multimodal` (`crates/vince-core/src/lib.rs`) and called by `vinceApi.analyzeMultimodal` (`frontend/src/services/api.ts`) from the **Research** view.

### Request JSON (`MultimodalRequest`)
```json
{
  "filename": "screenshot.png",
  "mime_type": "image/png",
  "data_base64": "data:image/png;base64,iVBORw0KGgo...",
  "prompt": "Summarize what is shown in this diagram.",
  "model": null
}
```
- `filename` (`string`, required): Original filename (used for extension detection and audit logging).
- `mime_type` (`string`, required): MIME type reported by the client.
- `data_base64` (`string`, required): Standard base64 string; an optional `data:<mime>;base64,` prefix is automatically stripped (`split(',').next_back()`).
- `prompt` (`string`, required): Non-empty trimmed prompt.
- `model` (`string | null`, optional): Optional Ollama model ID override; defaults via `select_local_model(..., "chat.quick")`.

### Response JSON (`200 OK`, `MultimodalResponse`)
```json
{
  "filename": "screenshot.png",
  "kind": "image",
  "model_used": "qwen3.5:2b",
  "extracted_chars": 184320,
  "output": "..."
}
```
- `filename` (`string`): Echoed filename.
- `kind` (`"image" | "text"`): Processing branch taken.
- `model_used` (`string`): Ollama model ID selected and invoked.
- `extracted_chars` (`number`):
  - When `kind == "image"`: decoded byte length (`bytes.len()`).
  - When `kind == "text"`: UTF-8 byte length of the extracted text excerpt (`excerpt.len()`, capped at the first 6,000 Unicode characters after `String::from_utf8_lossy`).
- `output` (`string`): Model response text.

### Routing, Limits & Status Codes
- **Image Branch (`kind: "image"`):** Triggered when `mime_type` starts with `image/` or `filename` ends with `.png`, `.jpg`, `.jpeg`, or `.webp`. Calls `OllamaProvider::generate_with_images` (`POST /api/chat`, `think: false`) and logs audit action `multimodal.image`.
- **PDF Rejection (`400 Bad Request`):** Requests with `.pdf` extension or `application/pdf` MIME type are rejected with `"Binary PDF extraction crate is not bundled yet. Attach PNG/JPG screenshot of the page or TXT/MD/CSV/code file for local analysis."`.
- **Text/Code Branch (`kind: "text"`):** Decodes bytes via `String::from_utf8_lossy`, takes up to 6,000 characters fenced as untrusted data, calls `OllamaProvider::generate`, and logs audit action `multimodal.doc`.
- **Status Codes:**
  - `200 OK` — Analysis succeeded (`MultimodalResponse`).
  - `400 Bad Request` — Empty prompt, invalid base64 payload, decoded size outside `1 byte ..= 10 MB`, or `.pdf` / `application/pdf` upload.
  - `413 Payload Too Large` — Returned by Axum's default 2 MB `Json` body extractor limit if the raw JSON request exceeds 2 MB (~1.5 MB binary before base64 expansion), before handler-level 10 MB decoded validation runs.
  - `503 Service Unavailable` — Ollama is offline or no local model is available.
  - `500 Internal Server Error` — Upstream Ollama generation failure.
