# VINCE — Deployment Notes

- **Current target:** Local Windows 11 desktop (`127.0.0.1:8787` loopback only, $0 cloud cost).
- **Native Tauri 2 desktop application:** Implemented in [`apps/desktop/src-tauri/`](./apps/desktop/src-tauri/tauri.conf.json) (`vince-desktop`, product name `VINCE`, version `0.2.0`, identifier `local.vince.desktop`). It embeds [`vince_core::run_server("127.0.0.1:8787")`](./apps/desktop/src-tauri/src/main.rs) directly on startup and serves the compiled UI from [`frontend/dist/`](./frontend/dist/index.html) inside WebView2 (`159.0.4402.78` verified on host).
- **Database persistence:** On Windows, `vince-core` resolves SQLite storage to `%LOCALAPPDATA%\VINCE\vince.db` (configured in [`crates/vince-core/src/lib.rs`](./crates/vince-core/src/lib.rs)), falling back to `data/vince.db` only when `LOCALAPPDATA` is unset.
- **Local model runtime:** Requires local Ollama running at `http://127.0.0.1:11434` (override via `VINCE_OLLAMA_URL`; see [`MODEL_CONFIGURATION.md`](./MODEL_CONFIGURATION.md)).

## Windows 11 Desktop Build & Launch Workflow

1. **Build the frontend bundle** (outputs to `frontend/dist/`, detected automatically at runtime via `'__TAURI_INTERNALS__' in window` in [`frontend/src/services/api.ts`](./frontend/src/services/api.ts)):
   ```powershell
   cd C:\Projects\AI_Agents\vince\frontend
   npm run build
   ```
2. **Build the release Tauri desktop binary** (outputs `C:\Projects\AI_Agents\vince\target\release\vince-desktop.exe`):
   ```powershell
   cd C:\Projects\AI_Agents\vince
   cargo build --release -p vince-desktop
   ```
3. **Launch the desktop application** using [`scripts/launch-vince-desktop.ps1`](./scripts/launch-vince-desktop.ps1) (validates `target\release\vince-desktop.exe` exists and prints build instructions if missing):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\launch-vince-desktop.ps1
   ```
4. **Optional — Create a Windows Desktop shortcut** using [`scripts/create-desktop-shortcut.ps1`](./scripts/create-desktop-shortcut.ps1), which creates `C:\Users\prane\OneDrive\Desktop\VINCE.lnk` pointing to `target\release\vince-desktop.exe` with icon [`apps\desktop\src-tauri\icons\icon.ico`](./apps/desktop/src-tauri/icons/icon.ico):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\create-desktop-shortcut.ps1
   ```
5. **Development mode (standalone core + Vite HMR):** Use [`scripts/start-vince.ps1`](./scripts/start-vince.ps1) to start `cargo run -p vince-core` (`127.0.0.1:8787`) and `npm run dev` (`127.0.0.1:5173`) in separate PowerShell windows.

## Companion Mobile & Optional Local Voice

- **Android companion & local Whisper/Piper roadmap:** See [`./docs/ANDROID_AND_VOICE_ROADMAP.md`](./docs/ANDROID_AND_VOICE_ROADMAP.md) for Capacitor Android packaging (`webDir: "dist"`), mandatory authentication & encrypted transport prerequisites before any LAN exposure beyond `127.0.0.1`, and optional CPU-only Whisper/Piper setup sized for Ryzen 5 / 16 GB RAM.

## Cloud Status

- **AWS Educate (~$140 reported):** Credits, expiry, and eligible services **NOT VERIFIED**. Zero cloud resources have been provisioned ($0 local-only).
