# VINCE — Android Companion & Local Voice Roadmap

This document records the **verified current repository baseline** and the concrete engineering steps required to (1) package the shared frontend for Android via Capacitor, (2) satisfy mandatory security gates before any non-loopback network exposure, and (3) run optional local Whisper STT and Piper TTS on the Ryzen 5 / 16 GB RAM host at $0 cloud cost.

---

## 1. Verified Current Baseline (Honest State)

| Area | Current Verified State in Repository | Gaps Remaining Before Target Feature Works |
|---|---|---|
| **Shared Frontend Bundle** | [`frontend/dist/`](../frontend/dist/index.html) builds cleanly from [`frontend/`](../frontend/package.json) with `< 900px` mobile CSS breakpoints in [`frontend/src/styles/app.css`](../frontend/src/styles/app.css). | [`frontend/src/components/NavRail.tsx`](../frontend/src/components/NavRail.tsx) currently renders **5 mobile tabs** (`overview`, `intelligence`, `voice`, `memory`, `system`) and does **not** yet implement a `More` drawer for `research`, `developer`, `learning`, `automation`, and `settings` on narrow screens (`<= 900px`). |
| **API Origin Detection** | [`frontend/src/services/api.ts`](../frontend/src/services/api.ts) checks `'__TAURI_INTERNALS__' in window` to choose `'http://127.0.0.1:8787'` vs `''` (relative path). | Inside a Capacitor WebView, relative `''` resolves to the WebView origin (`https://localhost` / `http://localhost` / `capacitor://localhost`), not the host `vince-core` server. Configurable `API_BASE` + Capacitor CORS origins are not wired yet. |
| **Capacitor Android Project** | **Not yet initialized.** No `capacitor.config.*` or `android/` directory exists in `frontend/` or the repo root. | Needs `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `npx cap add android`, and APK build/install. |
| **Voice Pipeline** | [`frontend/src/App.tsx`](../frontend/src/App.tsx) implements browser Web Audio `VoiceWaveform` + browser `SpeechRecognition` PTT. [`crates/vince-core/src/engines.rs`](../crates/vince-core/src/engines.rs) (`GET /api/voice/status`) probes `where whisper`, `where whisper-cli`, and `where piper` on `PATH`. | No audio upload/STT or TTS synthesis endpoints (`POST /api/voice/transcribe`, `POST /api/voice/speak`) exist in [`crates/vince-core/src/lib.rs`](../crates/vince-core/src/lib.rs) yet, and `whisper-cli`/`piper` are not installed on `PATH` by default. |
| **Host Auth & Transport** | `vince-desktop` and `vince-core` bind exclusively to `127.0.0.1:8787` with `user_id = "local-owner"` and no auth middleware. | **Unsafe to expose on LAN/Wi-Fi as-is.** Requires bearer/session auth, encrypted transport, strict CORS, and rate limiting before binding beyond loopback. |

---

## 2. Capacitor Android Companion Packaging (Shared `frontend/dist`)

The Android companion reuses the single compiled [`frontend/dist/`](../frontend/dist/index.html) bundle rather than duplicating UI code or running an inference engine on the phone. Target device from [`docs/PHASE0_AUDIT.md`](./PHASE0_AUDIT.md): **Samsung Galaxy M17 (`SM-M176B`, Android 17)** (`adb` `1.0.41` verified present on host).

### Step A — Required Code Wiring Before Mobile API Calls Work

Before packaging an APK that communicates with `vince-core`, complete these two codebase updates (currently **not** implemented):

1. **Configurable `API_BASE` in [`frontend/src/services/api.ts`](../frontend/src/services/api.ts):**
   - Replace the two-branch `'__TAURI_INTERNALS__' in window ? 'http://127.0.0.1:8787' : ''` check with a persisted runtime endpoint setting (e.g., `localStorage` override or `VITE_VINCE_API_BASE`) so the Capacitor WebView targets `http://127.0.0.1:8787` (during USB `adb reverse` testing) or the authenticated HTTPS/VPN host URL (for remote/LAN usage), and attaches the device auth token header.
2. **Allow Capacitor origins in `CorsLayer` (`crates/vince-core/src/lib.rs`):**
   - `CorsLayer` in [`crates/vince-core/src/lib.rs`](../crates/vince-core/src/lib.rs) currently allows only `http://127.0.0.1:5173`, `http://localhost:5173`, `http://tauri.localhost`, and `tauri://localhost`.
   - Add Capacitor's WebView origins:
     - `https://localhost` (**modern Capacitor Android default** unless `server.androidScheme` is explicitly set to `"http"`),
     - `http://localhost` (if `server.androidScheme: "http"` is configured for local HTTP/USB `adb reverse` testing),
     - `capacitor://localhost` (standard Capacitor scheme compatibility).
   - Also add `Authorization` to `.allow_headers(...)` once bearer token middleware is enabled, and add a `More` navigation drawer to [`frontend/src/components/NavRail.tsx`](../frontend/src/components/NavRail.tsx) so all 10 views are reachable on `<= 900px` screens.

### Step B — Build & Package `frontend/dist` with Capacitor

Run inside `C:\Projects\AI_Agents\vince\frontend`:

```powershell
cd C:\Projects\AI_Agents\vince\frontend

# 1. Build the shared React + Vite production bundle into frontend/dist
npm run build

# 2. Install Capacitor core, CLI, and Android platform (dev/build tooling)
npm install @capacitor/core
npm install -D @capacitor/cli @capacitor/android

# 3. Initialize Capacitor pointing webDir to the existing dist/ folder
npx cap init "VINCE" "local.vince.companion" --web-dir "dist"

# 4. Generate the native Android project under frontend/android/
npx cap add android

# 5. Sync updated frontend/dist assets whenever UI code changes
npm run build
npx cap sync android
```

In `capacitor.config.ts` (or `capacitor.config.json`), confirm `webDir: "dist"` and only set `server.androidScheme: "http"` during local USB `adb reverse` testing if avoiding self-signed TLS on loopback; revert to `https` (`https://localhost`) with proper TLS for any non-USB transport.

### Step C — USB-Only Dev Testing (`adb reverse`) & APK Install

For zero-LAN-exposure testing over USB on the Samsung Galaxy M17 (`SM-M176B`):

```powershell
# 1. Verify M17 is authorized over USB
adb devices -l

# 2. Forward device loopback port 8787 -> host loopback 127.0.0.1:8787 (no LAN binding needed!)
adb reverse tcp:8787 tcp:8787

# 3. Build debug APK via Gradle (or open in Android Studio with: npx cap open android)
cd C:\Projects\AI_Agents\vince\frontend\android
.\gradlew.bat assembleDebug

# 4. Install onto Samsung Galaxy M17 (SM-M176B)
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

With `adb reverse tcp:8787 tcp:8787`, `vince-core` continues listening strictly on `127.0.0.1:8787` while the phone WebView reaches `http://127.0.0.1:8787` solely over the USB cable.

---

## 3. Mandatory Authentication & Transport Gate Before LAN Exposure

**Hard Security Gate:** Do **NOT** change `vince_core::run_server("127.0.0.1:8787")` to `0.0.0.0:8787` or a LAN IP until **all four controls below** are implemented and verified in `crates/vince-core`:

1. **Per-Device Bearer / Session Token Middleware:**
   - Currently all endpoints (`/api/tasks`, `/api/approvals/:id/decide`, `/api/tools/:id/run`, `/api/security/folders`, `/api/memory`) assume a trusted local caller (`"local-owner"`).
   - Before binding beyond `127.0.0.1`, require a cryptographically random per-device token (`Authorization: Bearer <token>`) stored hashed in SQLite (`vince-storage`), with explicit pairing/revocation and constant-time comparison.
2. **Encrypted Transport (TLS/HTTPS or VPN Tunnel):**
   - Never send prompts, memory notes, RAG excerpts, or bearer tokens over plaintext HTTP across Wi-Fi.
   - Terminate TLS (e.g., local reverse proxy with trusted cert) **or** keep `vince-core` bound to a private encrypted tunnel interface (WireGuard / Tailscale) rather than raw LAN `0.0.0.0`.
3. **Strict CORS & Origin Enforcement:**
   - Restrict `CorsLayer` to the exact expected origins (`http://tauri.localhost`, `tauri://localhost`, `https://localhost`, etc.) and reject wildcard `*` origins.
4. **Rate Limiting & Body-Size Guard:**
   - Apply request rate limiting on `/api/*` and enforce explicit `DefaultBodyLimit` bounds on `POST /api/multimodal/analyze` and future voice audio upload routes to prevent memory exhaustion on the 16 GB RAM host.

---

## 4. Optional Local Whisper & Piper Voice Setup (Ryzen 5 / 16 GB RAM, $0 Cloud)

VINCE runs 100% locally on an **AMD Ryzen 5 7535HS (6C/12T) with 15.19 GB usable RAM** (`docs/PHASE0_AUDIT.md`). Because Ollama models already occupy shared system RAM during inference, CPU-only voice binaries must stay compact.

### RAM Coexistence Budget (16 GB Host)

| Component | Recommended Asset | Disk Size | Est. Resident RAM | Notes |
|---|---|---|---|---|
| **Windows + Desktop Shell** | OS + `vince-desktop.exe` (WebView2) | — | ~4.5–6.0 GB | Baseline host + Tauri UI |
| **Local LLM (Ollama)** | `qwen3.5:2b` (fast) or `qwen3.5:4b` (balanced) | 2.50 GB / 3.10 GB | ~3.0–4.5 GB | Avoid `gemma4:12b` (7.47 GB) while STT/TTS are loaded |
| **Local STT (`whisper-cli`)** | `ggml-base.en.bin` (or `ggml-small.en-q5_1.bin`) | ~142 MB (or ~190 MB) | ~350–550 MB | Fast CPU transcription on 6C/12T Ryzen 5 |
| **Local TTS (`piper`)** | `en_US-amy-low.onnx` (or `en_US-lessac-medium.onnx`) | ~20 MB (or ~60 MB) | ~100–250 MB | On-demand synthesis; exits or stays lightweight |
| **Combined Headroom** | `qwen3.5:4b` + `base.en` + `lessac-medium` | ~3.30 GB | **~8.0–11.3 GB** | Leaves ~4–7 GB margin on 16 GB RAM |

### Installation Steps (`whisper-cli` & `piper` on `PATH`)

[`detect_voice_status()`](../crates/vince-core/src/engines.rs) checks `where whisper`, `where whisper-cli`, and `where piper` on Windows `PATH`.

1. **Whisper.cpp (`whisper-cli.exe`) — CPU-only:**
   - **Prebuilt option (recommended on this host):** Download a Windows x64 release of `whisper.cpp` containing `whisper-cli.exe` (no build tools needed).
   - **From-source option:** As noted in [`docs/PHASE0_AUDIT.md`](./PHASE0_AUDIT.md), `cmake` is currently **MISSING** on the host, so install CMake + MSVC C++ workload before compiling `whisper.cpp` locally.
   - Download an English CPU model (`ggml-base.en.bin` ~142 MB for lowest latency, or `ggml-small.en-q5_1.bin` ~190 MB for higher accuracy) into a local directory such as `C:\Tools\vince-voice\models\`.
   - Place `whisper-cli.exe` in a folder on Windows `PATH` (e.g., `C:\Tools\vince-voice\`) and verify:
     ```powershell
     where.exe whisper-cli
     whisper-cli -m C:\Tools\vince-voice\models\ggml-base.en.bin -f sample.wav
     ```

2. **Piper TTS (`piper.exe`) — CPU-only:**
   - Download the Windows x64 `piper` release archive (`piper.exe` + `onnxruntime.dll` + `espeak-ng-data/`) into `C:\Tools\vince-voice\piper\`.
   - Download a compact English ONNX voice pair (both `.onnx` and `.onnx.json`):
     - `en_US-lessac-medium.onnx` (~60 MB — clearer natural voice), or
     - `en_US-amy-low.onnx` (~20 MB — lowest RAM & fastest CPU synthesis).
   - Add `C:\Tools\vince-voice\piper\` to Windows `PATH` and verify:
     ```powershell
     where.exe piper
     "VINCE local voice check." | piper --model C:\Tools\vince-voice\models\en_US-lessac-medium.onnx --output_file test.wav
     ```

3. **Verify Detection & Planned Backend Wiring:**
   - Once `whisper-cli.exe` and `piper.exe` are on `PATH`, restart `vince-desktop.exe` (or `vince-core`) and confirm `GET http://127.0.0.1:8787/api/voice/status` returns `"whisper_available": true` and `"piper_available": true`.
   - **Planned backend endpoints (not yet implemented in [`crates/vince-core/src/lib.rs`](../crates/vince-core/src/lib.rs)):**
     - `POST /api/voice/transcribe`: accepts bounded audio (WAV/WebM), converts if needed, runs `whisper-cli` via `tokio::process::Command` with timeout and `spawn_blocking`/async guard, returns transcript text.
     - `POST /api/voice/speak`: accepts text, runs `piper` to produce WAV audio bytes/stream for playback in [`frontend/src/App.tsx`](../frontend/src/App.tsx) without relying on Edge/WebView2 OS speech services.
