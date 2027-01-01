# VINCE — Local-First Personal Intelligence Operating Environment

**VINCE** (`v0.3.0`) is a local-first, Rust-first personal intelligence operating environment packaged as a native **Tauri 2 Windows desktop app** (`apps/desktop/src-tauri`, `vince-desktop`) with an editorial React + TypeScript + Vite dashboard (`frontend/`).

## Implemented Capabilities (Verified Locally)

- **Central Orchestrator & Task Lifecycle (`crates/vince-core`):** Modular monolith (`Tokio`, `Axum`, `Serde`, `SQLx`, `SQLite`, `Reqwest`, `Tracing`, `Sysinfo`) with strict task state transitions, live SSE `/api/events`, approval gates, and secret redaction.
- **Local LLM Routing (`crates/vince-model-router`):** Provider-independent Ollama client (`http://127.0.0.1:11434`, `qwen3.5:2b/4b`, `gemma4:12b`) plus vision analysis (`POST /api/multimodal/analyze`) and optional RAM-only API key mode.
- **Warm Neural Voice Pipeline (`scripts/vince_whisper_daemon.py`):** Persistent `faster-whisper base.en` INT8 CPU daemon (~`764 ms` steady-state STT on Ryzen 5 7535HS; `small.en` selectable), native 44.1 kHz -> 16 kHz resampling, `POST /api/voice/fast-reply` (`keep_alive: "30m"`), Windows SAPI TTS, allowlisted laptop voice navigation, and 30 s natural follow-up window.
- **Next-Gen Dual Terminal (`terminal_ws.rs`, `VinceTerminal.tsx`):** Native Shell (`pwsh`/`powershell`/`cmd`/WSL), dedicated **VCL** interpreter (no fallthrough to shell), approval-gated UAC Admin execution, PID tree kill, and AI command previews.
- **n8n Automation Gateway (`automation.rs`, `infrastructure/n8n/`):** 12-family workflow registry, circuit breaker (3 failures -> OPEN), bounded retries (idempotent only), and atomic SHA-256 artifact persistence.
- **Living Orbit / Aura Core UI (`frontend/`):** Radial command hub reflecting real SSE operational state, **Biggychan** emotion suggestion node, and live system telemetry.
- **Security (`crates/vince-security`):** Anti-CSRF header (`X-Vince-Request: 1`), folder allowlists, SSRF blocks, approval gates, and word-boundary-safe secret redaction.

## Architecture

```mermaid
flowchart LR
    UI["React + TS Dashboard\n(frontend/)"] -->|HTTP / SSE / WS| Core["vince-core\n(Axum + Tokio Orchestrator)"]
    Tauri["Tauri 2 Shell\n(apps/desktop/src-tauri)"] --> UI
    Core --> Sec["vince-security\n(Allowlists, SSRF, Redaction)"]
    Core --> Router["vince-model-router\n(Ollama / Optional RAM Key)"]
    Core --> Store["vince-storage\n(SQLx + SQLite)"]
    Router --> Ollama["Local Ollama\n(127.0.0.1:11434)"]
    Core --> Voice["faster-whisper Daemon\n(scripts/vince_whisper_daemon.py)"]
    Core --> N8N["n8n Automation Gateway\n(infrastructure/n8n/)"]
```

## Verification Status (`Beta Ready` — Local Desktop)

- `cargo test --workspace --exclude vince-desktop`: **22/22 unit tests passing** (incl. 8 security tests).
- `frontend`: `tsc --noEmit` & `vite build` passing (`v0.3.0`, synced with `Cargo.toml` & `tauri.conf.json`).
- `cargo build --release -p vince-desktop`: `18.66 MB` portable release binary built cleanly (installer bundling pending NSIS/WiX).
- GitHub Actions CI: `ci.yml` passing; `release.yml` builds artifacts on `workflow_dispatch` / `v*` tags.
- *Limitations:* Live inference requires local Ollama running; Windows installer (NSIS/MSI) is not yet bundled.

## Quick Start

```powershell
# Launch compiled desktop app (from repository root)
powershell -ExecutionPolicy Bypass -File .\scripts\launch-vince-desktop.ps1

# Or build from source
cd frontend; npm ci; npm run build
cd ..; cargo build --release -p vince-desktop
```

## Documentation Index
- [ARCHITECTURE.md](./ARCHITECTURE.md) · [SECURITY.md](./SECURITY.md) · [API_CONTRACTS.md](./API_CONTRACTS.md) · [MODEL_CONFIGURATION.md](./MODEL_CONFIGURATION.md) · [DEVELOPMENT.md](./DEVELOPMENT.md) · [TESTING.md](./TESTING.md) · [DEPLOYMENT.md](./DEPLOYMENT.md) · [CHANGELOG.md](./CHANGELOG.md)
- [docs/AUTOMATION_ARCHITECTURE.md](./docs/AUTOMATION_ARCHITECTURE.md) · [docs/DESIGN_SYSTEM.md](./docs/DESIGN_SYSTEM.md) · [docs/ANDROID_AND_VOICE_ROADMAP.md](./docs/ANDROID_AND_VOICE_ROADMAP.md)

## License
Licensed under the [Apache License 2.0](./LICENSE).
