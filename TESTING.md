# VINCE — Testing & Verification Strategy

Never mark untested features as verified. All checks below reflect exact crates, scripts, and endpoints present in the repository.

## 1. Rust Unit Tests (`cargo test --workspace`)

Unit tests (`#[cfg(test)] mod tests`) are implemented inside 5 workspace crates/modules (note: the top-level [`tests/`](./tests) directory exists and is currently empty):

- [`crates/vince-common/src/lib.rs`](./crates/vince-common/src/lib.rs) (`vince-common`): task lifecycle state-machine valid and invalid transitions (`TaskState::can_transition_to`).
- [`crates/vince-security/src/lib.rs`](./crates/vince-security/src/lib.rs) (`vince-security`): approval gate detection, sensitive attachment gating, secret redaction (`redact_secrets`), unauthorized path blocking (`ensure_path_authorized`), protected directory blocking (`validate_grant_folder`), SSRF URL validation (`validate_research_url`), and sensitive filename detection (`is_sensitive_filename`).
- [`crates/vince-storage/src/lib.rs`](./crates/vince-storage/src/lib.rs) (`vince-storage`): `sqlite::memory:` schema migration, memory CRUD/versioning/search/delete, indexed chunk storage/search, and audit log persistence.
- [`crates/vince-model-router/src/lib.rs`](./crates/vince-model-router/src/lib.rs) (`vince-model-router`): RAM-aware local model selection (`chat.quick` / `system.status` vs `general.reasoning`) and explicit model override routing.
- [`crates/vince-core/src/engines.rs`](./crates/vince-core/src/engines.rs) (`vince-core::engines`): HTML tag/script stripper (`strip_html_tags`) and overlapping text chunker (`chunk_text`).

## 2. Frontend Static & Bundle Verification

Run from [`frontend/`](./frontend/package.json):

```powershell
cd frontend && npm run typecheck && npm run build
```

- `npm run typecheck`: strict TypeScript check (`tsc --noEmit`).
- `npm run build`: Vite production bundle written to `frontend/dist/` (consumed by the Tauri 2 desktop shell via `apps/desktop/src-tauri/tauri.conf.json`).

## 3. PowerShell Script Syntax Verification

Verify [`scripts/launch-vince-desktop.ps1`](./scripts/launch-vince-desktop.ps1) and [`scripts/create-desktop-shortcut.ps1`](./scripts/create-desktop-shortcut.ps1) with Windows PowerShell's AST parser without executing the shortcut creation side effect against the Desktop:

```powershell
foreach ($script in @('scripts\launch-vince-desktop.ps1', 'scripts\create-desktop-shortcut.ps1')) {
  $tokens = $null
  $errors = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $script), [ref]$tokens, [ref]$errors)
  if ($errors.Count -gt 0) { throw "Parse errors in $script" }
  Write-Host "$script : OK (0 parse errors)"
}
```

## 4. Live Tauri Desktop & API Verification Checklist

After launching `target\release\vince-desktop.exe` (via `scripts/launch-vince-desktop.ps1`):

1. **Persistence check:** Confirm `%LOCALAPPDATA%\VINCE\vince.db` is created/updated on startup (`Get-Item "$env:LOCALAPPDATA\VINCE\vince.db"`).
2. **Health & Ollama check (`GET /api/health`):** Verify HTTP `200` from `http://127.0.0.1:8787/api/health` with `database_ok: true`, `ollama_online: true` (when Ollama is running on `127.0.0.1:11434`), and expected model list.
3. **Multimodal Image & Docs Analyzer (`POST /api/multimodal/analyze`):**
   - **Image:** Upload a `.png`/`.jpg`/`.webp` in the **Research** view (or send base64 JSON) and verify `kind: "image"` returns a vision response from Ollama.
   - **Text/Code:** Upload a `.txt`/`.md`/`.csv`/`.rs`/`.py`/`.ts` file and verify `kind: "text"` returns analyzed output.
   - **PDF rejection:** Submit a `.pdf` (`application/pdf`) payload directly to `POST /api/multimodal/analyze` and verify HTTP `400 Bad Request` stating binary PDF extraction is not bundled yet.
4. **Approval gate & task cancellation:** Submit a guarded prompt (or run `sorter.apply` via `POST /api/tools/sorter.apply/run`), confirm task enters `WAITING_FOR_APPROVAL` and appears in `GET /api/approvals`, then verify both `POST /api/approvals/:id/decide` and `POST /api/tasks/:id/cancel` update state and audit logs cleanly.
