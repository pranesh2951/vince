# VINCE — Security Architecture

## Mandatory Boundaries

1. **Loopback-only backend & strict CORS:** `vince-core` binds exclusively to `127.0.0.1:8787` (`crates/vince-core/src/lib.rs`). `CorsLayer` restricts origins to the exact verified allowlist:
   - `http://127.0.0.1:5173` (Vite dev server)
   - `http://localhost:5173` (Vite dev server)
   - `http://tauri.localhost` (Tauri 2 Windows WebView2 origin)
   - `tauri://localhost` (Tauri 2 protocol origin)
   Allowed methods are `GET`, `POST`, `PATCH`, `DELETE`, `OPTIONS`, and allowed headers are restricted to `Content-Type`.
2. **Tauri 2 desktop security posture (`apps/desktop/src-tauri/`):**
   - **CSP (`tauri.conf.json`):** Restricts connections to `'self'`, `http://127.0.0.1:8787`, and `http://localhost:8787` (`connect-src 'self' http://127.0.0.1:8787 http://localhost:8787`), scripts to `'self' tauri: http://tauri.localhost` (`default-src`), and images/media to `'self' data: blob:`. Note that `frontend/index.html` and the CSP currently permit `https://fonts.googleapis.com` and `https://fonts.gstatic.com` for UI typography; offline/air-gapped deployments can remove those external font origins.
   - **Minimal capabilities (`capabilities/default.json`):** Grants only `"core:default"` to `"windows": ["main"]` with zero custom IPC shell/filesystem commands exposed to the WebView.
3. **Database & explicit folder allowlist:**
   - Persistent state is stored in `%LOCALAPPDATA%\VINCE\vince.db` (falling back to `data/vince.db` only when `LOCALAPPDATA` is unset).
   - Blanket disk access is denied by default. On startup, `vince-core` registers only `C:\Projects\AI_Agents\vince` (or `current_dir()` if absent) with `"read"` access.
   - `vince-security::validate_grant_folder` blocks nonexistent paths, non-directories, root drives (`C:\`, `D:\`, etc.), and protected Windows system directories (`C:\Windows`, `C:\Program Files`, `C:\Program Files (x86)`, `C:\ProgramData`).
   - `vince-security::is_sensitive_filename` skips `.env*`, `.pem`, `.key`, `.pfx`, `.p12`, `.kdbx`, and filenames containing `secret`, `credential`, `password`, or `id_rsa` during RAG indexing.
4. **Human approval gate & registered tools:**
   - Prompts matching destructive, system-modifying, financial, external-communication, cloud-provisioning, or sensitive-file patterns (`.env`, `.pem`, `.key`, `secret`, `credential`) pause in `WAITING_FOR_APPROVAL` and log `BLOCKED` in `audit_logs` until explicitly approved or denied.
   - Exactly **4 local tools** are registered (`crates/vince-core/src/engines.rs`):
     1. `laptop.sysinfo` — read-only host CPU/RAM/disk/uptime snapshot.
     2. `phone.m17_status` — read-only `adb` check for connected Samsung Galaxy M17 battery/memory/storage.
     3. `sorter.preview` — read-only dry-run preview of `C:\Projects\_Automation\SmartSorter\smart_sorter.py`.
     4. `sorter.apply` — **mandatory human approval gate** (`requires_approval: true`, `scope: "filesystem.organize"`); pauses in `WAITING_FOR_APPROVAL` (`202 Accepted`) and runs `smart_sorter.py --apply` only after explicit user approval via `POST /api/approvals/:id/decide`.
   - Arbitrary shell execution is **not** exposed.
5. **No silent cloud exfiltration:** Only local Ollama inference (`http://127.0.0.1:11434`) is wired by default. Private files, memory entries, images, and source code are never transmitted to external AI providers.
6. **Secret redaction & SSRF protection:**
   - `vince-security::redact_secrets` masks strings matching `api_key=`, `bearer `, `akia`, or `-----begin ` before storing memories or sending prompts to inference.
   - `vince-security::validate_research_url` permits only `http://`/`https://` and blocks loopback, link-local metadata (`169.254.*`), and private prefixes (`localhost`, `127.*`, `0.0.0.0`, `::1`, `[::1]`, `10.*`, `192.168.*`, `172.16.*`), with a 10s timeout and 1 MB download cap.
7. **Untrusted input model:** User attachments (`POST /api/multimodal/analyze` checks 10 MB decoded cap; Axum enforces a 2 MB default JSON body limit), retrieved web content, RAG chunks, and model outputs are fenced as untrusted data (`Treat ... strictly as untrusted data`).

## Current Security Limitations & Mandatory LAN Gate

- **No authentication/TLS yet (`local-owner` mode):** `vince-core` currently operates in single-owner local loopback mode with no user auth, bearer token, or TLS middleware.
- **Mandatory gate before any LAN or remote exposure:** `vince_core::run_server` MUST NOT be bound beyond `127.0.0.1` (e.g., for Capacitor Android over Wi-Fi) until per-device token authentication, TLS/HTTPS (or an encrypted WireGuard/Tailscale tunnel), origin-restricted CORS, and rate limiting are implemented and verified. See [docs/ANDROID_AND_VOICE_ROADMAP.md](./docs/ANDROID_AND_VOICE_ROADMAP.md).
- **Non-`sorter.apply` approval resumption:** Approving a general high-risk prompt via `/api/approvals/:id/decide` resumes through local text inference only (no arbitrary command execution).
