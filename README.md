# VINCE

**VINCE** (v0.2) is a local-first, Rust-first personal intelligence operating environment packaged as a native **Tauri 2 desktop application** (`apps/desktop/src-tauri`, `vince-desktop`) with an editorial React + TypeScript + Vite dashboard (`frontend/`).

## Architecture Overview

- **Native Desktop Shell (`apps/desktop/src-tauri/`):** Tauri 2 (`vince-desktop`, v0.2.0) embeds `vince_core::run_server("127.0.0.1:8787")` on startup via `tauri::async_runtime::spawn` and serves the built UI bundle from `frontend/dist` (`1360×860`, `#070a0d` dark canvas, minimal `core:default` capabilities).
- **Core Backend (`crates/`):** Rust modular monolith (`Tokio`, `Axum`, `Serde`, `SQLx`, `SQLite`, `Reqwest`, `Tracing`, `Sysinfo`)
  - `vince-common` — Shared domain models (`TaskRecord`, `MultimodalRequest`/`MultimodalResponse`, etc.) and strict task lifecycle state machine
  - `vince-security` — Explicit folder allowlist, high-risk approval gate, input validation, SSRF URL filter, secret redaction
  - `vince-storage` — SQLite persistence at `%LOCALAPPDATA%\VINCE\vince.db` (fallback `data/vince.db` only when `LOCALAPPDATA` is unset)
  - `vince-model-router` — `ModelProvider` trait + live Ollama HTTP client (`http://127.0.0.1:11434`), `generate_with_images` multimodal support (`qwen3.5:2b`, `gemma4:12b`), and `think: false`
  - `vince-core` — Axum HTTP server (`127.0.0.1:8787`), live host telemetry, RAG indexing/search, `POST /api/multimodal/analyze`, local tools (`laptop.sysinfo`, `phone.m17_status`, `sorter.preview`, approval-gated `sorter.apply`), and central task orchestrator
- **Frontend (`frontend/`):** React + TypeScript + Vite dashboard (`frontend/dist`). `frontend/src/services/api.ts` auto-detects Tauri via `'__TAURI_INTERNALS__' in window` (routing directly to `http://127.0.0.1:8787` in desktop builds and relative `/api/*` in Vite dev mode) and includes the Multimodal Image & Docs Analyzer in the **Research** view.

## Quick Start

### 1. Native Tauri 2 Desktop Mode (Recommended)
Launch the compiled desktop binary (`target\release\vince-desktop.exe`):
```powershell
powershell -ExecutionPolicy Bypass -File C:\Projects\AI_Agents\vince\scripts\launch-vince-desktop.ps1
```
Optionally create a Windows Desktop shortcut (`C:\Users\prane\OneDrive\Desktop\VINCE.lnk` with `apps\desktop\src-tauri\icons\icon.ico`):
```powershell
powershell -ExecutionPolicy Bypass -File C:\Projects\AI_Agents\vince\scripts\create-desktop-shortcut.ps1
```
If building from source first:
```powershell
cd C:\Projects\AI_Agents\vince\frontend
npm run build
cd C:\Projects\AI_Agents\vince
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
cargo build --release -p vince-desktop
```

### 2. Development Mode (Standalone Core + Vite HMR)
One-command launcher (opens two PowerShell windows for `cargo run -p vince-core` and `npm run dev`):
```powershell
powershell -ExecutionPolicy Bypass -File C:\Projects\AI_Agents\vince\scripts\start-vince.ps1
```
Or run manually in separate terminals:
```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
cd C:\Projects\AI_Agents\vince
cargo run -p vince-core
```
```powershell
cd C:\Projects\AI_Agents\vince\frontend
npm run dev
```
Open `http://127.0.0.1:5173`. Vite proxies `/api/*` directly to `http://127.0.0.1:8787`.

### 3. Local Inference & Persistence
- **Ollama (`http://127.0.0.1:11434`):** Ensure Ollama is running locally with vision-capable models such as `qwen3.5:2b` or `gemma4:12b` (plus `qwen3.5:4b` for general reasoning). Override via `VINCE_OLLAMA_URL` if needed.
- **Database:** State persists to `%LOCALAPPDATA%\VINCE\vince.db` across restarts.
- **Multimodal Endpoint:** Image (`image/*`, `.png`, `.jpg`, `.jpeg`, `.webp`) and plain-text/code document analysis runs locally through `POST /api/multimodal/analyze`.

## Documentation Index
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [SECURITY.md](./SECURITY.md)
- [API_CONTRACTS.md](./API_CONTRACTS.md)
- [MODEL_CONFIGURATION.md](./MODEL_CONFIGURATION.md)
- [DEVELOPMENT.md](./DEVELOPMENT.md)
- [TESTING.md](./TESTING.md)
- [DEPLOYMENT.md](./DEPLOYMENT.md)
- [CHANGELOG.md](./CHANGELOG.md)
- [docs/PHASE0_AUDIT.md](./docs/PHASE0_AUDIT.md)
- [docs/DESIGN_SYSTEM.md](./docs/DESIGN_SYSTEM.md)
- [docs/ANDROID_AND_VOICE_ROADMAP.md](./docs/ANDROID_AND_VOICE_ROADMAP.md)
