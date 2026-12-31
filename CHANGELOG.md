# Changelog

## 0.5.0 — 2026-12-26
- **Master Automation Orchestration System & n8n Gateway** (`crates/vince-core/src/automation.rs`, `frontend/src/components/AutomationStudio.tsx`, `infrastructure/n8n/`):
  - **12-family persistent SQLite workflow library** (`workflow_registry`, `workflow_executions`, `automation_artifacts`): Personal, Research, Developer, Learning, Document/File, Communication (approval-gated), System, Multi-Agent, Productivity, Data, Integration (`n8n` webhook), and Self-Management.
  - **Universal 15-stage execution lifecycle** with real output validation, **atomic artifact persistence** (`.tmp` → `rename` → SHA-256 verification under `%LOCALAPPDATA%\VINCE\artifacts\`), honest `PARTIALLY_COMPLETED` reporting on save failures, **idempotency-key deduplication**, bounded exponential backoff retries (idempotent only), **3-failure Circuit Breaker**, cancellation registry, and mandatory approval gates.
  - **Secured local n8n bundle:** `infrastructure/n8n/docker-compose.n8n.yml` bound to `127.0.0.1:5678`, `.env.example`, and importable workflow JSON (`vince_daily_briefing.json`).
  - **Full Automation Studio UI:** 7 tabs (`Gateway`, `Library`, `Create / Import`, `Executions`, `Artifacts`, `Recovery`, `Analytics`).
- **Living Orbit Dashboard & Biggychan** (`LivingOrbitHub.tsx`, `SketchPanels.tsx`): full-screen Central Brain (Ollama or optional RAM-only API Key), dashed Firewall ring, 8 radial orbital nodes (incl. `Biggychan` and orbiting `n8n` sub-node), and live animated SSE access beams.

## 0.4.0 — 2026-12-25
- **VINCE Next-Generation Terminal Workstation** (`VinceTerminal.tsx`, `crates/vince-core/src/terminal_ws.rs`):
  - **7 integrated views:** `Terminal`, `Processes`, `Intelligence`, `Projects`, `History`, `Workflows`, `Monitoring`.
  - **Multi-tab & split-pane workspace:** Up to 12 named tabs, horizontal/vertical split panes with resizable slider, session restoration (`localStorage`), themes (`graphite` / `obsidian` / `emerald`), font/opacity controls, full-screen mode, drag-and-drop file paths, autocomplete, copy output, and toggleable contextual side panel.
  - **Dual execution architecture:** Real **Native Shell Mode** detecting host shells (`PowerShell 7`, `Windows PowerShell 5.1`, `cmd.exe`, and `WSL` distros) with real PID tracking, timeout enforcement, `taskkill /T /F` termination, and secret redaction; PLUS dedicated **VCL interpreter** (`POST /api/vcl/execute`, never falls through to shell), aliases (`vcl_aliases`), and safe built-in pipelines (`project-check`, `system-audit`, `workspace-health`).
  - **AI Command Intelligence:** Local Ollama (`think: false`) natural-language-to-command previews and error diagnostics (`POST /api/terminal/ai-suggest`), never executing automatically.
  - **Project detection:** `POST /api/developer/detect` detects Rust/Node/Python/Go toolchains, manifests, git status, and build/test commands inside authorized folders only.
- **VINCE Aura Core** (`AuraCore.tsx`, `useAuraEvents.ts`, `GET /api/events` SSE):
  - Replaced static SVG orb with a **GPU-lightweight Canvas2D 3D-projected neural-geometric sphere** (Fibonacci lattice, organic neural pathways, concentric gyro rings, calibrated outer scan ring, bounded orbiting particles, SVG fallback, reduced-motion & quality controls, hidden-tab pause).
  - **11 real operational states** (`IDLE`, `LISTENING`, `THINKING`, `RESEARCHING`, `DEVELOPING`, `LEARNING`, `SPEAKING`, `MULTI_AGENT`, `MONITORING`, `ATTENTION`, `ERROR`) driven by live **SSE `/api/events`**, task records, approvals, and real microphone audio amplitude.
  - **Interactive controls:** single-click focus command bar, double-click expand Core Control Panel, click-and-hold push-to-talk, right-click Core menu, mouse parallax, scroll zoom, keyboard shortcuts, **Task Orbit** tied to real task IDs with cancel action, and **Live Neural Topology** strip.

## 0.3.0 — 2026-12-25
- Added **inbuilt two-way terminal** (`TerminalPanel.tsx`, `POST /api/terminal/run`, `GET /api/terminal/history`, SQLite `terminal_logs`) inside the **Developer** view:
  - **Normal (`user`) mode:** Runs silently via `CREATE_NO_WINDOW` (no flashing console popups) inside VINCE's explicitly allowlisted working directories (`ensure_path_authorized`).
  - **Administrative (`admin`) mode:** Two-layer permission gate — pauses every elevated command in `WAITING_FOR_APPROVAL` (`scope: terminal.admin`, `risk: high`), then launches the official Windows UAC prompt (`Start-Process -Verb RunAs`) only after human approval (never bypasses UAC). Destructive normal commands (`terminal.exec`) also require approval.
  - Captures and persists truncated `stdout`/`stderr` (32 KB cap, UTF-8 BOM stripped), `exit_code`, `duration_ms`, and mode; supports Up/Down history, `Ctrl+L` display clear (SQLite audit preserved), and quick safe command chips.
- Fixed the 5 High-Severity audit findings (`SEC-01` approval replay, `SEC-02` SSRF vectors, `SEC-03` `X-Vince-Request: 1` anti-CSRF guard, `REL-01` multimodal body cap, `REL-02` mobile `More` drawer exposing all 10 views).
- Eliminated flashing console windows by replacing `where` with pure-Rust `PATH` scanning and wrapping child processes in `CREATE_NO_WINDOW`.

## 0.2.0 — 2026-12-25
- Added native Tauri 2 Windows desktop application ([`apps/desktop/src-tauri/`](./apps/desktop/src-tauri/tauri.conf.json), crate `vince-desktop`) embedding `vince_core::run_server("127.0.0.1:8787")` and serving the compiled [`frontend/dist/`](./frontend/dist/index.html) bundle.
- Added `'__TAURI_INTERNALS__' in window` auto-detection in [`frontend/src/services/api.ts`](./frontend/src/services/api.ts) so the shared frontend connects directly to `http://127.0.0.1:8787` inside Tauri while keeping relative `/api/*` routing in Vite dev mode.
- Updated SQLite persistence in [`crates/vince-core/src/lib.rs`](./crates/vince-core/src/lib.rs) to store `vince.db` at `%LOCALAPPDATA%\VINCE\vince.db` on Windows (falling back to `data/vince.db` only when `LOCALAPPDATA` is unset).
- Added Multimodal Image & Docs Analyzer: `POST /api/multimodal/analyze` in [`crates/vince-core/src/lib.rs`](./crates/vince-core/src/lib.rs), `OllamaProvider::generate_with_images` with `think: false` in [`crates/vince-model-router/src/lib.rs`](./crates/vince-model-router/src/lib.rs), and the **Local multimodal analyzer (Image & Docs)** UI in the `Research` view of [`frontend/src/App.tsx`](./frontend/src/App.tsx) (explicitly returning `400` for unbundled `.pdf` binary extraction).
- Added PowerShell desktop launch and shortcut scripts ([`scripts/launch-vince-desktop.ps1`](./scripts/launch-vince-desktop.ps1) and [`scripts/create-desktop-shortcut.ps1`](./scripts/create-desktop-shortcut.ps1)) and created the Android & local voice roadmap ([`docs/ANDROID_AND_VOICE_ROADMAP.md`](./docs/ANDROID_AND_VOICE_ROADMAP.md)).
- Added local RAG chunking & TF-ranked retrieval (`indexed_chunks`) with SHA-256 provenance and sensitive-file skipping, injected as untrusted context into task execution.
- Added explicit folder allowlist management (`POST`/`DELETE /api/security/folders`) blocking root drives & protected Windows directories.
- Added memory versioning (`PATCH /api/memory/:id`).
- Added allowlisted local tools (`laptop.sysinfo`, `phone.m17_status`, `sorter.preview`, and approval-gated `sorter.apply`).
- Added Learning (`explain` / `quiz`), SSRF-safe Research (`research_reports`), and honest Voice status (`whisper`/`piper` check + browser Web Speech API PTT).
- Wired all 10 React dashboard views to live v0.2 backend APIs.

## 0.1.0 — 2026-12-25
- Completed Phase 0 environment, hardware, Ollama, and 70-skill audit ([`docs/PHASE0_AUDIT.md`](./docs/PHASE0_AUDIT.md)).
- Delivered Phase 1 original VINCE dashboard ([`frontend/`](./frontend/package.json)): graphite/emerald/cyan design system, 10 navigation views, SVG Intelligence Core, Activity Timeline, Contextual Panel, Command Bar, real Web Audio VoiceWaveform, Telemetry Strip, responsive Android/mobile layout.
- Scaffolded Phase 2–3 Rust-first modular monolith (`vince-common`, `vince-security`, `vince-storage`, `vince-model-router`, `vince-core`) with SQLx/SQLite persistence, Ollama integration, approval gates, cancellation, and live telemetry.
