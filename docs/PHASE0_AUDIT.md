# VINCE — Phase 0 Environment & Skill Audit

**Audit Date:** 2026-12-25  
**Target Workspace:** `C:\Projects\AI_Agents\vince`  
**Host OS:** Windows 11 Home Single Language (Build `26300.10253`, 26H2)

## 1. Hardware Baseline

| Component | Detected Specification | Engineering Constraint |
|---|---|---|
| CPU | AMD Ryzen 5 7535HS (6C / 12T) | Good async I/O & Rust compilation; CPU-bound local LLM inference |
| RAM | 15.19 GB total (~5.55 GB free at audit time) | Must keep VINCE idle footprint tight (< 150 MB without model loaded); avoid duplicate Ollama instances |
| GPU | AMD Radeon(TM) Graphics (512 MB reported dedicated / shared VRAM) | Local inference primarily CPU/shared-RAM; prefer `qwen3.5:2b` & `qwen3.5:4b` |
| Storage | `C:` NVMe SSD — 206 GB free / 475.8 GB total | Ample space for Rust target, SQLite DB, and docs |
| Android Target | Samsung Galaxy M17 (`SM-M176B`, Android 17) via ADB/scrcpy | Remote/mobile companion scope (no duplicated engine) |

## 2. Toolchain Audit

| Tool | Status | Version / Location | Notes |
|---|---|---|---|
| `rustc` / `cargo` / `rustup` | **INSTALLING** | `Rustlang.Rustup 1.29.3` via `winget` | Required for Phase 2 Rust workspace |
| MSVC `link.exe` | **OK** | VS 2022 Community `14.44.35207` | Found under `VC\Tools\MSVC\14.44.35207\bin\Hostx86\x64\link.exe` |
| WebView2 Runtime | **OK** | `159.0.4402.78` | Ready for Tauri 2 desktop shell |
| Node.js / npm | **OK** | `v26.15.1` / `11.21.3` | Ready for Phase 1 React + TypeScript + Vite frontend |
| Git | **OK** | `2.56.1.windows.2` | Ready |
| Python | **OK** | `3.13.17` | Optional specialist workers only (not a second backend) |
| Ollama | **OK (ONLINE)** | `0.40.26` (`http://127.0.0.1:11434`) | Local inference verified live |
| `adb` / `scrcpy` | **OK** | `1.0.41` / `5.1` | Ready for authorized Samsung M17 integration |
| Docker | **OK** | `29.9.2` | Optional; stopped at boot to save RAM |
| `aws` CLI | **MISSING** | — | Not needed until Phase 10 (credit verification & approved cloud) |
| `cmake` | **MISSING** | — | Only needed if compiling native Whisper.cpp / Piper later |

### Live Ollama Models Detected

| Model | Disk Size | Practical RAM Guidance (16 GB Host) |
|---|---|---|
| `qwen3.5:2b` | 2.50 GB | Default fast router & lightweight chat |
| `qwen3.5:4b` | 3.10 GB | Default general assistant & planning |
| `gemma:latest` | 4.67 GB | Optional secondary local model |
| `gemma4:12b` | 7.47 GB | Heavy tasks only when other apps are closed |

## 3. Installed Specialist Agent Skills Audit

Global root: `C:\Users\prane\.gemini\config\skills\` — **70 active valid skills, 0 collisions, 0 malformed frontmatter.**

| Source Repository | Status | Notes |
|---|---|---|
| `anthropics/skills` | **INSTALLED (19)** | `frontend-design`, `mcp-builder`, `webapp-testing`, `pdf`, `docx`, `pptx`, `xlsx`, `skill-creator`, etc. |
| `vercel-labs/agent-skills` | **INSTALLED (9)** | `react-best-practices`, `composition-patterns`, `web-design-guidelines`, `react-native-skills`, etc. |
| `obra/superpowers` | **INSTALLED (15)** | `brainstorming`, `writing-plans`, `executing-plans`, `systematic-debugging`, `test-driven-development`, `verification-before-completion`, etc. |
| `trailofbits/skills` | **INSTALLED (20 core + 98 archived)** | Active core includes `sharp-edges`, `supply-chain-risk-auditor`, `modern-python`, `property-based-testing`, `differential-review`, `audit-context-building`, `semgrep`, `fp-check`, `diagramming-code`. Niche skills archived in `trailofbits-skills-catalog`. |
| `sollexia/agent-skills` | **ATTACHED (Catalog)** | `awesome-agent-skills-catalog` (`1,424+` external links; local progressive-disclosure reference). |
| `sickn33/antigravity-awesome-skills` | **NOT INSTALLED** | Not present on disk; not reinstalled blindly. |

### Plugins & MCP

- Installed plugins: `claude-openrouter`, `cloudflare`, `context7`.
- **Gap identified:** No dedicated Rust / Tokio / Axum / Tauri 2 skill is installed locally. Mitigated using Context7 docs lookup and strict Rust compiler / `cargo test` verification.

### Security Review of Skills

- All third-party skills are treated strictly as untrusted reference guidance.
- None are permitted to override VINCE's explicit permission boundaries, folder allowlists, or no-silent-exfiltration rules.

## 4. Phase 0 Blockers & Mitigations

1. **Rust toolchain installing (`rustup`):** Building Phase 1 (React/TypeScript/Vite dashboard) immediately while `rustup` finishes, then verifying `cargo` + MSVC linking (including checking Windows SDK availability) before Phase 2 compilation.
2. **Windows SDK libraries:** `C:\Program Files (x86)\Windows Kits\10\Lib` appeared empty during quick scan; will verify during `cargo check` and install only if missing.
3. **AWS Educate credits (~$140 reported):** Unverified; Phase 10 remains strictly gated until verified and explicitly approved.
