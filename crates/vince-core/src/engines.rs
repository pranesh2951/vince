use anyhow::Result;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};
use sysinfo::{Disks, System};
use vince_common::{DevInspectResponse, IndexResult, ToolInfo, VoiceStatus};
use vince_security::{ensure_path_authorized, is_sensitive_filename, validate_research_url};
use vince_storage::Storage;

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    "target",
    ".venv",
    "__pycache__",
    "dist",
    "build",
];

const INDEX_EXTS: &[&str] = &[
    "md", "txt", "rs", "py", "ts", "tsx", "js", "json", "csv", "toml", "yaml", "yml",
];

const MAX_FILE_BYTES: u64 = 512 * 1024;
const MAX_FILES_PER_INDEX: usize = 250;
const CHUNK_CHARS: usize = 1200;

/// Creates a subprocess that never flashes a console window on Windows GUI builds (`vince-desktop.exe`).
fn silent_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Checks if an executable exists on PATH without spawning a subprocess (`where.exe`).
fn exists_on_path(stem: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    let exts: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ""]
    } else {
        &[""]
    };
    for dir in std::env::split_paths(&path_var) {
        for ext in exts {
            let candidate = dir.join(format!("{}{}", stem, ext));
            if candidate.is_file() {
                return true;
            }
        }
    }
    false
}

pub fn list_tools() -> Vec<ToolInfo> {
    vec![
        ToolInfo {
            id: "laptop.sysinfo".into(),
            name: "Laptop Telemetry Snapshot".into(),
            description: "Reads live CPU, RAM, and C: drive free space directly from the host OS.".into(),
            scope: "system.read".into(),
            requires_approval: false,
            risk: "low".into(),
        },
        ToolInfo {
            id: "phone.m17_status".into(),
            name: "Samsung M17 Status (ADB)".into(),
            description: "Read-only ADB check for connected Android device battery, storage, and RAM.".into(),
            scope: "device.read".into(),
            requires_approval: false,
            risk: "low".into(),
        },
        ToolInfo {
            id: "sorter.preview".into(),
            name: "SmartSorter Dry-Run Preview".into(),
            description: "Previews how SmartSorter would classify files in Downloads without moving anything.".into(),
            scope: "filesystem.read".into(),
            requires_approval: false,
            risk: "low".into(),
        },
        ToolInfo {
            id: "sorter.apply".into(),
            name: "SmartSorter Apply (Downloads)".into(),
            description: "Moves files inside Downloads into organized folders (undo-safe via sort-undo).".into(),
            scope: "filesystem.organize".into(),
            requires_approval: true,
            risk: "medium".into(),
        },
    ]
}

pub fn run_sysinfo_tool() -> String {
    let mut sys = System::new_all();
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let cpu = sys.global_cpu_usage();
    let ram_used_gb = sys.used_memory() as f64 / 1_073_741_824.0;
    let ram_total_gb = sys.total_memory() as f64 / 1_073_741_824.0;
    let disks = Disks::new_with_refreshed_list();
    let disk_line = disks
        .list()
        .iter()
        .find(|d| d.mount_point().to_string_lossy().to_uppercase().starts_with("C:"))
        .map(|d| {
            format!(
                "{:.1} GB free / {:.1} GB total",
                d.available_space() as f64 / 1_073_741_824.0,
                d.total_space() as f64 / 1_073_741_824.0
            )
        })
        .unwrap_or_else(|| "unavailable".into());
    format!(
        "Host Snapshot\n- CPU usage: {:.1}%\n- RAM used: {:.2} / {:.2} GB\n- Storage (C:): {}\n- Uptime: {}s",
        cpu,
        ram_used_gb,
        ram_total_gb,
        disk_line,
        System::uptime()
    )
}

pub fn run_m17_status_tool() -> String {
    let adb_out = silent_command("adb")
        .args(["devices", "-l"])
        .output();
    let Ok(out) = adb_out else {
        return "ADB binary not found on PATH.".into();
    };
    let devs = String::from_utf8_lossy(&out.stdout).to_string();
    if !devs.lines().skip(1).any(|l| l.contains("\tdevice") || l.contains(" device ")) {
        return format!("No authorized Samsung M17 currently connected via USB/ADB.\n\n{}", devs.trim());
    }
    let sh = silent_command("adb")
        .args([
            "shell",
            "df -h /data | tail -n 1; grep -E 'MemTotal|MemAvailable|SwapFree' /proc/meminfo; dumpsys battery | grep -E 'level:|temperature:|status:|health:'",
        ])
        .output();
    match sh {
        Ok(s) => format!(
            "Samsung M17 Live Status\n{}\n{}",
            String::from_utf8_lossy(&s.stdout).trim(),
            String::from_utf8_lossy(&s.stderr).trim()
        )
        .trim()
        .to_string(),
        Err(e) => format!("ADB query failed: {}", e),
    }
}

pub fn run_sorter_tool(apply: bool) -> String {
    let script = r"C:\Projects\_Automation\SmartSorter\smart_sorter.py";
    if !Path::new(script).exists() {
        return format!("SmartSorter script not found at {}", script);
    }
    let mut cmd = silent_command("python");
    cmd.arg(script);
    if apply {
        cmd.arg("--apply");
    }
    match cmd.output() {
        Ok(o) => {
            let stdout = String::from_utf8_lossy(&o.stdout);
            let stderr = String::from_utf8_lossy(&o.stderr);
            if stderr.trim().is_empty() {
                stdout.trim().to_string()
            } else {
                format!("{}\n{}", stdout.trim(), stderr.trim())
            }
        }
        Err(e) => format!("Failed to invoke python SmartSorter: {}", e),
    }
}

pub fn detect_voice_status() -> VoiceStatus {
    let whisper = exists_on_path("whisper") || exists_on_path("whisper-cli");
    let piper = exists_on_path("piper");
    VoiceStatus {
        whisper_available: whisper,
        piper_available: piper,
        browser_ptt_supported: true,
        note: if whisper || piper {
            "Local voice binaries detected.".into()
        } else {
            "Whisper/Piper binaries not installed locally; browser Web Audio waveform & Web Speech API PTT are active.".into()
        },
    }
}

fn sha256_hex(data: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data.as_bytes());
    hex::encode(hasher.finalize())
}

fn chunk_text(text: &str) -> Vec<String> {
    let mut chunks = Vec::new();
    let chars: Vec<char> = text.chars().collect();
    let mut start = 0;
    while start < chars.len() {
        let end = (start + CHUNK_CHARS).min(chars.len());
        let slice: String = chars[start..end].iter().collect();
        let trimmed = slice.trim();
        if !trimmed.is_empty() {
            chunks.push(trimmed.to_string());
        }
        if end == chars.len() {
            break;
        }
        start = end.saturating_sub(150);
    }
    chunks
}

fn walk_dir(dir: &Path, out: &mut Vec<PathBuf>, skipped_sensitive: &mut usize) {
    if out.len() >= MAX_FILES_PER_INDEX {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_FILES_PER_INDEX {
            break;
        }
        let path = entry.path();
        if path.is_dir() {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !SKIP_DIRS.contains(&name.as_str()) {
                walk_dir(&path, out, skipped_sensitive);
            }
        } else if path.is_file() {
            if is_sensitive_filename(&path) {
                *skipped_sensitive += 1;
                continue;
            }
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if INDEX_EXTS.contains(&ext.as_str()) {
                if let Ok(meta) = path.metadata() {
                    if meta.len() > 0 && meta.len() <= MAX_FILE_BYTES {
                        out.push(path);
                    }
                }
            }
        }
    }
}

pub async fn index_authorized_folders(storage: &Storage) -> Result<IndexResult> {
    let folders = storage.list_authorized_folders().await?;
    let mut files = Vec::new();
    let mut skipped_sensitive = 0usize;
    for f in folders {
        walk_dir(Path::new(&f.path), &mut files, &mut skipped_sensitive);
    }
    let files_scanned = files.len();
    let mut files_indexed = 0usize;
    let mut chunks_stored = 0usize;
    for path in files {
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        let chunks = chunk_text(&content);
        if chunks.is_empty() {
            continue;
        }
        let hash = sha256_hex(&content);
        let src_str = path.display().to_string();
        if let Ok(n) = storage.replace_chunks_for_source(&src_str, &hash, &chunks).await {
            files_indexed += 1;
            chunks_stored += n;
        }
    }
    Ok(IndexResult {
        files_scanned,
        files_indexed,
        chunks_stored,
        skipped_sensitive,
    })
}

/// Read-only inspection of an explicitly authorized repository/folder (no writes, silent git).
pub fn inspect_authorized_repo(raw_path: &str, allowlist: &[PathBuf]) -> Result<DevInspectResponse> {
    let canon = ensure_path_authorized(Path::new(raw_path.trim()), allowlist)?;
    let mut top_entries = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&canon) {
        for entry in rd.flatten().take(30) {
            let name = entry.file_name().to_string_lossy().to_string();
            let marker = if entry.path().is_dir() { "/" } else { "" };
            top_entries.push(format!("{}{}", name, marker));
        }
    }
    top_entries.sort();

    let mut files = Vec::new();
    let mut skipped = 0usize;
    walk_dir(&canon, &mut files, &mut skipped);

    let git_branch = silent_command("git")
        .args(["-C", &canon.display().to_string(), "rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());

    let git_status = silent_command("git")
        .args(["-C", &canon.display().to_string(), "status", "--short"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            let txt = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if txt.is_empty() { "Clean working tree".to_string() } else { txt }
        });

    let recent_commits = silent_command("git")
        .args(["-C", &canon.display().to_string(), "log", "-n", "5", "--oneline"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    Ok(DevInspectResponse {
        path: canon.display().to_string().trim_start_matches(r"\\?\").to_string(),
        file_count: files.len(),
        top_entries,
        git_branch,
        git_status,
        recent_commits,
    })
}

const MAX_TERM_OUTPUT_BYTES: usize = 32 * 1024;

fn truncate_output(bytes: &[u8]) -> String {
    if bytes.len() <= MAX_TERM_OUTPUT_BYTES {
        String::from_utf8_lossy(bytes).to_string()
    } else {
        format!(
            "{}\n...[output truncated at 32 KB]",
            String::from_utf8_lossy(&bytes[..MAX_TERM_OUTPUT_BYTES])
        )
    }
}

fn pick_shell() -> &'static str {
    if exists_on_path("pwsh") {
        "pwsh"
    } else {
        "powershell.exe"
    }
}

/// Runs a non-elevated PowerShell command silently (`CREATE_NO_WINDOW`) in an authorized `cwd`.
pub fn run_terminal_normal(command: &str, cwd: &Path) -> (String, String, Option<i32>, u64) {
    let shell = pick_shell();
    let started = std::time::Instant::now();
    let res = silent_command(shell)
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command])
        .current_dir(cwd)
        .output();
    let elapsed = started.elapsed().as_millis() as u64;
    match res {
        Ok(o) => (
            truncate_output(&o.stdout).trim_end().to_string(),
            truncate_output(&o.stderr).trim_end().to_string(),
            o.status.code(),
            elapsed,
        ),
        Err(e) => ("".into(), format!("Failed to execute {}: {}", shell, e), Some(-1), elapsed),
    }
}

/// Runs an approved command elevated through Windows' official UAC prompt (`Start-Process -Verb RunAs`),
/// capturing stdout, stderr, and exit code back into VINCE. Never bypasses UAC.
pub fn run_terminal_admin_uac(command: &str, cwd: &Path) -> (String, String, Option<i32>, u64) {
    let started = std::time::Instant::now();
    let run_id = uuid::Uuid::new_v4().to_string();
    let tmp_dir = std::env::temp_dir();
    let script_path = tmp_dir.join(format!("vince_admin_{}.ps1", run_id));
    let out_path = tmp_dir.join(format!("vince_admin_{}.out.txt", run_id));
    let err_path = tmp_dir.join(format!("vince_admin_{}.err.txt", run_id));
    let code_path = tmp_dir.join(format!("vince_admin_{}.code.txt", run_id));

    let escaped_cwd = cwd.display().to_string().replace('\'', "''");
    let escaped_out = out_path.display().to_string().replace('\'', "''");
    let escaped_err = err_path.display().to_string().replace('\'', "''");
    let escaped_code = code_path.display().to_string().replace('\'', "''");

    let wrapper = format!(
        "$ErrorActionPreference = 'Continue'\n\
         Set-Location -LiteralPath '{cwd}'\n\
         try {{\n\
           $__res = Invoke-Command -ScriptBlock {{ {cmd} }} 2> '{err}' | Out-String -Width 200\n\
           $__res | Set-Content -LiteralPath '{out}' -Encoding utf8\n\
           $ec = if ($LASTEXITCODE -ne $null) {{ $LASTEXITCODE }} elseif ($?) {{ 0 }} else {{ 1 }}\n\
           $ec | Set-Content -LiteralPath '{code}' -Encoding ascii\n\
         }} catch {{\n\
           $_.Exception.Message | Add-Content -LiteralPath '{err}' -Encoding utf8\n\
           1 | Set-Content -LiteralPath '{code}' -Encoding ascii\n\
         }}\n",
        cwd = escaped_cwd,
        cmd = command,
        out = escaped_out,
        err = escaped_err,
        code = escaped_code
    );

    if let Err(e) = std::fs::write(&script_path, wrapper) {
        return (
            "".into(),
            format!("Failed to stage elevated script: {}", e),
            Some(-1),
            started.elapsed().as_millis() as u64,
        );
    }

    let launcher = format!(
        "try {{ $p = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"{}\"' -Verb RunAs -Wait -PassThru -ErrorAction Stop; exit 0 }} catch {{ Write-Error $_.Exception.Message; exit 1223 }}",
        script_path.display()
    );
    let launch_res = silent_command("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-Command", &launcher])
        .output();

    let stdout = std::fs::read(&out_path)
        .map(|b| {
            truncate_output(&b)
                .trim_start_matches('\u{feff}')
                .trim_end()
                .to_string()
        })
        .unwrap_or_default();
    let stderr = std::fs::read(&err_path)
        .map(|b| {
            truncate_output(&b)
                .trim_start_matches('\u{feff}')
                .trim_end()
                .to_string()
        })
        .unwrap_or_default();
    let exit_code = std::fs::read_to_string(&code_path)
        .ok()
        .and_then(|s| s.trim().parse::<i32>().ok());

    let _ = std::fs::remove_file(&script_path);
    let _ = std::fs::remove_file(&out_path);
    let _ = std::fs::remove_file(&err_path);
    let _ = std::fs::remove_file(&code_path);

    let elapsed = started.elapsed().as_millis() as u64;
    match launch_res {
        Ok(o) if !o.status.success() && exit_code.is_none() => (
            "".into(),
            "Windows UAC elevation prompt was cancelled or denied by the user.".into(),
            Some(1223),
            elapsed,
        ),
        Ok(_) => (stdout, stderr, exit_code.or(Some(0)), elapsed),
        Err(e) => ("".into(), format!("UAC launch failed: {}", e), Some(-1), elapsed),
    }
}

/// Lists real installed Windows SAPI TTS voices (silent, zero popup).
pub fn list_sapi_voices() -> Vec<String> {
    if !cfg!(windows) {
        return vec![];
    }
    let script = "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }; $s.Dispose()";
    silent_command("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// Speaks text aloud using Windows SAPI locally (`CREATE_NO_WINDOW`).
/// Passes text via environment variable to completely avoid PowerShell command injection.
pub fn speak_sapi(text: &str, voice: Option<&str>, rate: i32) -> Result<()> {
    if !cfg!(windows) {
        anyhow::bail!("Local SAPI TTS is available on Windows only.");
    }
    let cleaned: String = text.chars().take(900).collect();
    let clamped_rate = rate.clamp(-6, 6);
    let script = r#"
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$pref = $env:VINCE_TTS_VOICE
if ($pref) {
  try { $s.SelectVoice($pref) } catch {}
} else {
  $v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Name -match 'David|George|Ryan|Mark|Daniel' } | Select-Object -First 1
  if ($v) { try { $s.SelectVoice($v.VoiceInfo.Name) } catch {} }
}
$s.Rate = [int]$env:VINCE_TTS_RATE
$s.Volume = 100
$s.Speak($env:VINCE_TTS_TEXT)
$s.Dispose()
"#;
    let out = silent_command("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script])
        .env("VINCE_TTS_TEXT", cleaned)
        .env("VINCE_TTS_VOICE", voice.unwrap_or(""))
        .env("VINCE_TTS_RATE", clamped_rate.to_string())
        .output()?;
    if !out.status.success() {
        anyhow::bail!(
            "SAPI speech failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(())
}

/// Fetches a public HTTP(S) URL safely (SSRF-blocked, no redirects, 10s timeout, streamed 1 MB cap)
/// and strips HTML tags.
pub async fn fetch_research_excerpt(raw_url: &str) -> Result<(String, String)> {
    let url = validate_research_url(raw_url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("VINCE-Local-Research/0.2")
        .build()?;
    let mut resp = client.get(&url).send().await?;
    if resp.status().is_redirection() {
        anyhow::bail!("Redirect blocked (SSRF protection). Provide the final direct public URL.");
    }
    if !resp.status().is_success() {
        anyhow::bail!("Source returned HTTP {}", resp.status());
    }
    const MAX_FETCH_BYTES: usize = 1_048_576;
    if let Some(len) = resp.content_length() {
        if len > MAX_FETCH_BYTES as u64 {
            anyhow::bail!("Source response exceeds 1 MB limit ({} bytes).", len);
        }
    }
    let mut buf = Vec::with_capacity(64 * 1024);
    while let Some(chunk) = resp.chunk().await? {
        let remaining = MAX_FETCH_BYTES.saturating_sub(buf.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        buf.extend_from_slice(&chunk[..take]);
        if buf.len() >= MAX_FETCH_BYTES {
            break;
        }
    }
    let raw = String::from_utf8_lossy(&buf);
    let plain = strip_html_tags(&raw);
    let excerpt: String = plain.chars().take(6_000).collect();
    Ok((url, excerpt))
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    let mut skip_block = false;
    let lower = input.to_lowercase();
    let chars: Vec<char> = input.chars().collect();
    let lchars: Vec<char> = lower.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if !in_tag && chars[i] == '<' {
            let rest: String = lchars[i..(i + 10).min(lchars.len())].iter().collect();
            if rest.starts_with("<script") || rest.starts_with("<style") {
                skip_block = true;
            } else if rest.starts_with("</script") || rest.starts_with("</style") {
                skip_block = false;
            }
            in_tag = true;
        } else if in_tag && chars[i] == '>' {
            in_tag = false;
            out.push(' ');
        } else if !in_tag && !skip_block {
            out.push(chars[i]);
        }
        i += 1;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_stripper_removes_tags_and_scripts() {
        let html = "<html><head><style>body{}</style></head><body><script>evil()</script><h1>Zener Diode</h1><p>Voltage regulator</p></body></html>";
        let txt = strip_html_tags(html);
        assert!(txt.contains("Zener Diode"));
        assert!(txt.contains("Voltage regulator"));
        assert!(!txt.contains("evil()"));
        assert!(!txt.contains("<h1>"));
    }

    #[test]
    fn chunker_splits_long_text_with_overlap() {
        let text = "a".repeat(2500);
        let chunks = chunk_text(&text);
        assert!(chunks.len() >= 2);
    }
}
