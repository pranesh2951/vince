# VINCE — Architecture

VINCE follows a **Rust-first modular monolith** architecture with a native **Tauri 2 desktop shell**, designed for constrained local hardware (AMD Ryzen 5 7535HS, 16 GB RAM, integrated graphics).

## Workspace & Component Responsibilities

The Cargo workspace (`Cargo.toml`, `[workspace.package].version = "0.1.0"`) comprises 5 library/server crates under `crates/` and 1 native desktop shell under `apps/desktop/src-tauri/`:

1. **`vince-common`** (`crates/vince-common/`) — Canonical domain types (`TaskRecord`, `TaskState`, `TimelineEvent`, `ApprovalItem`, `MemoryItem`, `ModelInfo`, `SystemHealth`, `AuthorizedFolder`, `AuditEntry`, `MultimodalRequest`, `MultimodalResponse`, `VoiceStatus`, `ResearchReport`) and state-machine transition guards (`TaskState::can_transition_to`).
2. **`vince-security`** (`crates/vince-security/`) — Mandatory security controls: prompt validation (`<= 8,000` chars), high-risk approval detection (`filesystem.delete`, `system.modify`, `cloud.deploy`, `comms.external`, `secrets.access`), canonicalized folder allowlist validation (`validate_grant_folder`, `ensure_path_authorized`), sensitive filename filtering (`is_sensitive_filename`), SSRF URL filtering (`validate_research_url`), and secret redaction (`redact_secrets`).
3. **`vince-storage`** (`crates/vince-storage/`) — SQLx + SQLite persistence (`create_if_missing(true)`, `foreign_keys(true)`, `max_connections(5)`) managing 8 tables (`tasks`, `task_events`, `approvals`, `memories`, `authorized_folders`, `audit_logs`, `indexed_chunks`, `research_reports`).
   - **Database Path (`crates/vince-core/src/lib.rs`):** Resolves to `%LOCALAPPDATA%\VINCE\vince.db` on Windows (auto-creating `%LOCALAPPDATA%\VINCE`), falling back to `data/vince.db` only when `LOCALAPPDATA` is unset.
4. **`vince-model-router`** (`crates/vince-model-router/`) — `ModelProvider` trait and `OllamaProvider` HTTP implementation (`reqwest` + `rustls-tls`, 90s inference timeout, 3s `/api/tags` probe) targeting `http://127.0.0.1:11434` (or `VINCE_OLLAMA_URL`).
   - Supports text and vision calls via `generate_with_images` (`POST /api/chat` with `stream: false`, `think: false`, `temperature: 0.3`, `num_predict: 384`).
   - RAM-aware local model selection (`select_local_model`): honors explicit model selection when installed; otherwise prefers `qwen3.5:2b` for `"chat.quick"` / `"system.status"` and `qwen3.5:4b` for general reasoning. Host vision models (`qwen3.5:2b`, `gemma4:12b`) handle image payloads passed to `generate_with_images`.
5. **`vince-core`** (`crates/vince-core/`) — Central orchestration engine, graceful shutdown (`ctrl_c`), cancellation channel registry (`tokio::sync::watch`), `sysinfo` telemetry, RAG chunk indexer/searcher, local tool runners, `POST /api/multimodal/analyze`, and Axum HTTP server (`run_server(addr_str)`) bound exclusively to `127.0.0.1:8787`.
6. **`vince-desktop`** (`apps/desktop/src-tauri/`) — Native Tauri 2 desktop application (`tauri.conf.json`: `productName: "VINCE"`, `version: "0.2.0"`, `identifier: "local.vince.desktop"`):
   - `src/main.rs`: Initializes `tracing_subscriber` and calls `tauri::async_runtime::spawn(async { vince_core::run_server("127.0.0.1:8787").await })` inside `.setup(...)`, then launches the WebView2 window (`tauri::generate_context!()`). No custom Tauri IPC commands or system tray are registered.
   - `tauri.conf.json`: Serves built static assets from `frontendDist: "../../../frontend/dist"` in a `1360×860` (`minWidth: 420`, `minHeight: 640`, centered, resizable, `#070a0d` background) window with a strict CSP (`connect-src 'self' http://127.0.0.1:8787 http://localhost:8787`) and icons (`icons/icon.png`, `icons/icon.ico`).
   - `capabilities/default.json`: Minimal capability grant (`"windows": ["main"]`, `"permissions": ["core:default"]`).
7. **Frontend (`frontend/`)** — React 19 + TypeScript + Vite dashboard (`frontend/dist`).
   - `frontend/src/services/api.ts` detects the Tauri runtime via `'__TAURI_INTERNALS__' in window` and automatically sets `API_BASE = 'http://127.0.0.1:8787'` inside the native desktop shell, while using `''` (proxied `/api/*` via `frontend/vite.config.ts`) during browser dev mode.
   - `frontend/src/App.tsx` hosts 10 views (`overview`, `intelligence`, `voice`, `research`, `developer`, `learning`, `memory`, `automation`, `system`, `settings`), including the **Local multimodal analyzer (Image & Docs)** in the `research` view wired to `POST /api/multimodal/analyze`.

## Task Lifecycle

```text
CREATED -> PLANNING -> WAITING_FOR_APPROVAL (if high-risk) -> RUNNING -> VERIFYING -> COMPLETED | FAILED | CANCELLED
```

Every transition is persisted to SQLite (`tasks` and `task_events`) and displayed in the dashboard's **Activity timeline** without exposing private chain-of-thought.

## Intentionally Deferred Crates & Mobile/Voice Roadmap

Per directive ("do not create empty crates unnecessarily"), separate crates for `vince-voice`, `vince-research`, `vince-developer`, `vince-learning`, `vince-multimodal`, `vince-automation`, `vince-self-management`, and `vince-connectors` are only split out when independent crate boundaries are needed (core research, developer RAG, learning, local tool automation, and multimodal image/doc analysis currently live inside `vince-core` and `vince-model-router`).

For planned Capacitor Android companion packaging (reusing `frontend/dist`), mandatory LAN authentication/TLS prerequisites, and optional local Whisper/Piper voice binaries on Ryzen 5 / 16 GB RAM, see [docs/ANDROID_AND_VOICE_ROADMAP.md](./docs/ANDROID_AND_VOICE_ROADMAP.md).
