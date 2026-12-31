use anyhow::{anyhow, Result};
use chrono::Utc;
use std::{
    collections::HashMap,
    io::Read,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex as StdMutex},
    time::{Duration, Instant},
};
use vince_common::{
    AiCommandSuggestion, PipelineInfo, ProjectInfo, ShellInfo, TerminalProcessInfo,
};
use vince_model_router::{ModelProvider, OllamaProvider};
use vince_security::{ensure_path_authorized, redact_secrets, terminal_requires_approval};

const MAX_OUTPUT_BYTES: usize = 32 * 1024;
const DEFAULT_TIMEOUT_SECS: u64 = 60;
const MAX_TIMEOUT_SECS: u64 = 300;

#[cfg(windows)]
fn silent_cmd(program: &str) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut c = Command::new(program);
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

#[cfg(not(windows))]
fn silent_cmd(program: &str) -> Command {
    Command::new(program)
}

fn find_on_path(bin: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    let exts: &[&str] = if cfg!(windows) {
        &["", ".exe", ".cmd", ".bat"]
    } else {
        &[""]
    };
    for dir in std::env::split_paths(&paths) {
        for ext in exts {
            let candidate = dir.join(format!("{}{}", bin, ext));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn decode_wsl_output(bytes: &[u8]) -> String {
    // `wsl.exe -l -q` prints UTF-16LE on Windows with NUL bytes between ASCII chars.
    if bytes.iter().filter(|b| **b == 0).count() > bytes.len() / 4 && bytes.len() >= 2 {
        let u16s: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else {
        String::from_utf8_lossy(bytes).to_string()
    }
}

/// Probes host operating system for real installed shells (never fakes availability).
pub fn detect_available_shells() -> Vec<ShellInfo> {
    let mut shells = Vec::new();
    if cfg!(windows) {
        if let Some(p) = find_on_path("pwsh") {
            shells.push(ShellInfo {
                id: "pwsh".into(),
                name: "PowerShell 7".into(),
                path: p.display().to_string(),
                kind: "pwsh".into(),
                available: true,
                distro: None,
            });
        }
        let ps5 = find_on_path("powershell")
            .unwrap_or_else(|| PathBuf::from(r"C:\WINDOWS\System32\WindowsPowerShell\v1.0\powershell.exe"));
        shells.push(ShellInfo {
            id: "powershell".into(),
            name: "Windows PowerShell 5.1".into(),
            path: ps5.display().to_string(),
            kind: "powershell".into(),
            available: ps5.is_file(),
            distro: None,
        });
        let cmd = find_on_path("cmd").unwrap_or_else(|| PathBuf::from(r"C:\WINDOWS\system32\cmd.exe"));
        shells.push(ShellInfo {
            id: "cmd".into(),
            name: "Command Prompt (cmd)".into(),
            path: cmd.display().to_string(),
            kind: "cmd".into(),
            available: cmd.is_file(),
            distro: None,
        });
        if let Some(wsl_path) = find_on_path("wsl") {
            if let Ok(out) = silent_cmd(&wsl_path.display().to_string())
                .args(["-l", "-q"])
                .output()
            {
                if out.status.success() {
                    let txt = decode_wsl_output(&out.stdout);
                    for line in txt.lines() {
                        let distro = line.trim().trim_matches('\0').trim();
                        if distro.is_empty() || distro.eq_ignore_ascii_case("docker-desktop") {
                            continue;
                        }
                        shells.push(ShellInfo {
                            id: format!("wsl:{}", distro),
                            name: format!("WSL ({})", distro),
                            path: wsl_path.display().to_string(),
                            kind: "wsl".into(),
                            available: true,
                            distro: Some(distro.to_string()),
                        });
                    }
                }
            }
        }
    } else {
        for (id, name, bin) in [
            ("bash", "Bash", "bash"),
            ("zsh", "Zsh", "zsh"),
            ("sh", "POSIX sh", "sh"),
        ] {
            if let Some(p) = find_on_path(bin) {
                shells.push(ShellInfo {
                    id: id.into(),
                    name: name.into(),
                    path: p.display().to_string(),
                    kind: id.into(),
                    available: true,
                    distro: None,
                });
            }
        }
    }
    shells
}

struct TrackedProc {
    info: TerminalProcessInfo,
    started_instant: Instant,
    child: Arc<StdMutex<Option<Child>>>,
}

#[derive(Clone, Default)]
pub struct ActiveProcessRegistry {
    inner: Arc<StdMutex<HashMap<String, TrackedProc>>>,
}

impl ActiveProcessRegistry {
    pub fn list(&self) -> Vec<TerminalProcessInfo> {
        let map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: Vec<TerminalProcessInfo> = map
            .values()
            .map(|p| {
                let mut item = p.info.clone();
                item.elapsed_ms = p.started_instant.elapsed().as_millis() as u64;
                item
            })
            .collect();
        out.sort_by(|a, b| b.started_at.cmp(&a.started_at));
        out
    }

    pub fn kill(&self, id: &str) -> Result<bool> {
        let pid_and_child = {
            let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(p) = map.get_mut(id) {
                p.info.status = "KILLING".into();
                Some((p.info.pid, p.child.clone()))
            } else {
                None
            }
        };
        let Some((pid_opt, child_arc)) = pid_and_child else {
            return Ok(false);
        };
        if let Some(pid) = pid_opt {
            #[cfg(windows)]
            {
                let _ = silent_cmd("taskkill")
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .output();
            }
            #[cfg(not(windows))]
            {
                let _ = silent_cmd("kill")
                    .args(["-9", &pid.to_string()])
                    .output();
            }
        }
        if let Ok(mut guard) = child_arc.lock() {
            if let Some(mut c) = guard.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        Ok(true)
    }

    fn insert(
        &self,
        id: String,
        session_id: String,
        shell: String,
        command: String,
        cwd: String,
        mode: String,
        pid: Option<u32>,
        child: Arc<StdMutex<Option<Child>>>,
    ) {
        let info = TerminalProcessInfo {
            id: id.clone(),
            session_id,
            shell,
            command: redact_secrets(&command),
            cwd,
            mode,
            pid,
            status: "RUNNING".into(),
            started_at: Utc::now(),
            elapsed_ms: 0,
        };
        if let Ok(mut map) = self.inner.lock() {
            map.insert(
                id,
                TrackedProc {
                    info,
                    started_instant: Instant::now(),
                    child,
                },
            );
        }
    }

    fn remove(&self, id: &str) {
        if let Ok(mut map) = self.inner.lock() {
            map.remove(id);
        }
    }
}

fn truncate_and_redact(bytes: &[u8]) -> String {
    let raw = if bytes.len() <= MAX_OUTPUT_BYTES {
        String::from_utf8_lossy(bytes).to_string()
    } else {
        format!(
            "{}\n...[output truncated at 32 KB]",
            String::from_utf8_lossy(&bytes[..MAX_OUTPUT_BYTES])
        )
    };
    redact_secrets(raw.trim_start_matches('\u{feff}').trim_end())
}

fn build_shell_command(shell_id: &str, command: &str, cwd: &Path) -> Command {
    let sid = shell_id.trim();
    if let Some(distro) = sid.strip_prefix("wsl:") {
        let mut c = silent_cmd("wsl.exe");
        c.args(["-d", distro, "--", "sh", "-lc", command]).current_dir(cwd);
        return c;
    }
    match sid {
        "cmd" => {
            let mut c = silent_cmd("cmd.exe");
            c.args(["/d", "/s", "/c", command]).current_dir(cwd);
            c
        }
        "powershell" => {
            let mut c = silent_cmd("powershell.exe");
            c.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command])
                .current_dir(cwd);
            c
        }
        "pwsh" => {
            let bin = if find_on_path("pwsh").is_some() {
                "pwsh"
            } else {
                "powershell.exe"
            };
            let mut c = silent_cmd(bin);
            c.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command])
                .current_dir(cwd);
            c
        }
        "bash" | "zsh" | "sh" => {
            let mut c = silent_cmd(sid);
            c.args(["-lc", command]).current_dir(cwd);
            c
        }
        _ => {
            let bin = if cfg!(windows) {
                if find_on_path("pwsh").is_some() { "pwsh" } else { "powershell.exe" }
            } else {
                "sh"
            };
            let mut c = silent_cmd(bin);
            if cfg!(windows) {
                c.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command]);
            } else {
                c.args(["-lc", command]);
            }
            c.current_dir(cwd);
            c
        }
    }
}

pub struct ExecOutcome {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub shell_used: String,
    pub killed: bool,
}

/// Runs a real OS shell command with process tracking, timeout enforcement, cancellation support,
/// non-deadlocking piped stdout/stderr capture, and secret redaction.
pub fn run_shell_tracked(
    registry: &ActiveProcessRegistry,
    proc_id: &str,
    session_id: &str,
    shell_id: &str,
    command: &str,
    cwd: &Path,
    timeout_secs: Option<u64>,
) -> ExecOutcome {
    let resolved_shell = if shell_id.trim().is_empty() {
        if find_on_path("pwsh").is_some() {
            "pwsh".to_string()
        } else {
            "powershell".to_string()
        }
    } else {
        shell_id.trim().to_string()
    };

    let limit = Duration::from_secs(timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS).clamp(2, MAX_TIMEOUT_SECS));
    let started = Instant::now();
    let mut cmd = build_shell_command(&resolved_shell, command, cwd);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).stdin(Stdio::null());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return ExecOutcome {
                stdout: String::new(),
                stderr: format!("Failed to spawn {}: {}", resolved_shell, e),
                exit_code: Some(-1),
                duration_ms: started.elapsed().as_millis() as u64,
                shell_used: resolved_shell,
                killed: false,
            };
        }
    };

    let pid = Some(child.id());
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stdout_pipe {
            let _ = r.take((MAX_OUTPUT_BYTES * 2) as u64).read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stderr_pipe {
            let _ = r.take((MAX_OUTPUT_BYTES * 2) as u64).read_to_end(&mut buf);
        }
        buf
    });

    let child_arc = Arc::new(StdMutex::new(Some(child)));
    let cwd_display = cwd.display().to_string().trim_start_matches(r"\\?\").to_string();
    registry.insert(
        proc_id.to_string(),
        session_id.to_string(),
        resolved_shell.clone(),
        command.to_string(),
        cwd_display,
        "normal".into(),
        pid,
        child_arc.clone(),
    );

    let mut timed_out = false;
    let mut exit_code: Option<i32> = None;
    let mut killed = false;

    loop {
        if let Ok(mut guard) = child_arc.lock() {
            match guard.as_mut() {
                None => {
                    // Killed by registry.kill()
                    killed = true;
                    break;
                }
                Some(c) => match c.try_wait() {
                    Ok(Some(status)) => {
                        exit_code = status.code();
                        guard.take();
                        break;
                    }
                    Ok(None) => {}
                    Err(_) => {
                        guard.take();
                        break;
                    }
                },
            }
        } else {
            break;
        }
        if started.elapsed() >= limit {
            timed_out = true;
            let _ = registry.kill(proc_id);
            killed = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(60));
    }

    registry.remove(proc_id);
    let out_bytes = out_handle.join().unwrap_or_default();
    let err_bytes = err_handle.join().unwrap_or_default();
    let stdout = truncate_and_redact(&out_bytes);
    let mut stderr = truncate_and_redact(&err_bytes);
    if timed_out {
        stderr = if stderr.is_empty() {
            format!("Process terminated after exceeding {}s timeout.", limit.as_secs())
        } else {
            format!("{}\nProcess terminated after exceeding {}s timeout.", stderr, limit.as_secs())
        };
    } else if killed && exit_code.is_none() {
        stderr = if stderr.is_empty() {
            "Process terminated by user.".into()
        } else {
            format!("{}\nProcess terminated by user.", stderr)
        };
    }

    ExecOutcome {
        stdout,
        stderr,
        exit_code: if killed && exit_code.is_none() { Some(137) } else { exit_code },
        duration_ms: started.elapsed().as_millis() as u64,
        shell_used: resolved_shell,
        killed,
    }
}

/// Real project/toolchain detection inside an explicitly authorized directory.
pub fn detect_project_info(raw_path: &str, allowlist: &[PathBuf]) -> Result<ProjectInfo> {
    let canon = ensure_path_authorized(Path::new(raw_path.trim()), allowlist)?;
    let display = canon.display().to_string().trim_start_matches(r"\\?\").to_string();

    let mut manifests = Vec::new();
    for m in [
        "Cargo.toml",
        "package.json",
        "pnpm-lock.yaml",
        "yarn.lock",
        "bun.lockb",
        "package-lock.json",
        "pyproject.toml",
        "requirements.txt",
        "go.mod",
        "CMakeLists.txt",
        "Makefile",
    ] {
        if canon.join(m).is_file() {
            manifests.push(m.to_string());
        }
    }

    let (project_type, pkg_mgr, build_cmd, test_cmd) = if canon.join("Cargo.toml").is_file() {
        (
            "Rust Workspace / Crate",
            Some("cargo".to_string()),
            Some("cargo build".to_string()),
            Some("cargo test --workspace --exclude vince-desktop".to_string()),
        )
    } else if canon.join("package.json").is_file() {
        let pm = if canon.join("pnpm-lock.yaml").is_file() {
            "pnpm"
        } else if canon.join("yarn.lock").is_file() {
            "yarn"
        } else if canon.join("bun.lockb").is_file() {
            "bun"
        } else {
            "npm"
        };
        (
            "Node.js / TypeScript",
            Some(pm.to_string()),
            Some(format!("{} run build", pm)),
            Some(format!("{} test", pm)),
        )
    } else if canon.join("pyproject.toml").is_file() || canon.join("requirements.txt").is_file() {
        let pm = if find_on_path("uv").is_some() { "uv" } else { "pip" };
        (
            "Python",
            Some(pm.to_string()),
            None,
            Some(if pm == "uv" { "uv run pytest".into() } else { "pytest".into() }),
        )
    } else if canon.join("go.mod").is_file() {
        ("Go Module", Some("go".into()), Some("go build ./...".into()), Some("go test ./...".into()))
    } else {
        ("General Workspace", None, None, None)
    };

    let mut file_count = 0usize;
    if let Ok(rd) = std::fs::read_dir(&canon) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if matches!(name.as_str(), ".git" | "node_modules" | "target" | ".venv") {
                continue;
            }
            if e.path().is_file() {
                file_count += 1;
            }
        }
    }

    let git_branch = silent_cmd("git")
        .args(["-C", &display, "rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    let git_status = silent_cmd("git")
        .args(["-C", &display, "status", "--short"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            let t = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if t.is_empty() { "Clean working tree".to_string() } else { t }
        });
    let recent_commits = silent_cmd("git")
        .args(["-C", &display, "log", "-n", "5", "--oneline"])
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
        .unwrap_or_default();

    Ok(ProjectInfo {
        path: display,
        project_type: project_type.into(),
        package_manager: pkg_mgr,
        manifest_files: manifests,
        build_command: build_cmd,
        test_command: test_cmd,
        file_count,
        git_branch,
        git_status,
        recent_commits,
    })
}

pub fn list_builtin_pipelines() -> Vec<PipelineInfo> {
    vec![
        PipelineInfo {
            id: "project-check".into(),
            name: "project-check".into(),
            description: "Inspect authorized project toolchain, git status, and recent commits (read-only).".into(),
            steps: vec!["detect toolchain & manifests".into(), "inspect git branch & status".into(), "check recent commits".into()],
            requires_approval: false,
        },
        PipelineInfo {
            id: "system-audit".into(),
            name: "system-audit".into(),
            description: "Snapshot CPU/RAM/disk telemetry, SQLite health, Ollama models, and active terminal processes.".into(),
            steps: vec!["check SQLite & core health".into(), "probe Ollama models".into(), "list active terminal processes".into()],
            requires_approval: false,
        },
        PipelineInfo {
            id: "workspace-health".into(),
            name: "workspace-health".into(),
            description: "Report pending approvals, recent failed tasks, authorized folders, and installed shells.".into(),
            steps: vec!["check pending approvals".into(), "check failed/active tasks".into(), "probe installed OS shells".into()],
            requires_approval: false,
        },
    ]
}

/// Calls connected local Ollama to translate natural language (or an error) into a safe command preview.
/// Never executes the suggested command.
pub async fn suggest_command_ai(
    ollama: &OllamaProvider,
    prompt: &str,
    cwd: &str,
    shell: &str,
    last_error: Option<&str>,
    preferred_model: Option<&str>,
) -> Result<AiCommandSuggestion> {
    let (online, models) = ollama.health_and_models().await;
    if !online || models.is_empty() {
        return Err(anyhow!("Ollama is offline or no local model is available."));
    }
    let model = vince_model_router::select_local_model(preferred_model, &models, "developer.assist")
        .ok_or_else(|| anyhow!("No suitable local Ollama model found."))?;

    let sys = "You are VINCE Terminal Intelligence. Return ONLY strict JSON with keys: \
               \"command\" (string, a single exact command for the requested shell), \
               \"explanation\" (string, concise 1-2 sentence explanation), \
               \"risk\" (\"low\" | \"medium\" | \"high\"). No markdown fences, no extra prose.";
    let err_ctx = last_error
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("\nRecent error output to diagnose:\n{}", s.chars().take(1200).collect::<String>()))
        .unwrap_or_default();
    let user_msg = format!(
        "Target shell: {}\nWorking directory: {}\nRequest: {}{}",
        shell, cwd, prompt, err_ctx
    );

    let raw = ollama.generate(&model, sys, &user_msg).await?;
    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    let (cmd, explanation, llm_risk) = if let Ok(v) = serde_json::from_str::<serde_json::Value>(cleaned) {
        (
            v.get("command").and_then(|x| x.as_str()).unwrap_or("").trim().to_string(),
            v.get("explanation").and_then(|x| x.as_str()).unwrap_or("").trim().to_string(),
            v.get("risk").and_then(|x| x.as_str()).unwrap_or("medium").to_lowercase(),
        )
    } else {
        // Fallback if model returned plain text
        (
            String::new(),
            cleaned.chars().take(600).collect(),
            "medium".to_string(),
        )
    };

    let gate = if cmd.is_empty() {
        None
    } else {
        terminal_requires_approval(&cmd, false)
    };
    let requires_approval = gate.is_some() || llm_risk == "high";
    let risk = if gate.is_some() {
        "high".to_string()
    } else if matches!(llm_risk.as_str(), "low" | "medium" | "high") {
        llm_risk
    } else {
        "medium".to_string()
    };

    Ok(AiCommandSuggestion {
        prompt: prompt.to_string(),
        command: redact_secrets(&cmd),
        explanation: if explanation.is_empty() {
            "Review this command carefully before executing.".into()
        } else {
            explanation
        },
        risk,
        requires_approval,
        model_used: model,
    })
}

pub fn format_vcl_help() -> &'static str {
    "VINCE Command Language (VCL) — centralized interpreter (never falls through to shell)\n\
     \n\
     Core commands:\n\
       v help                       Show this command reference\n\
       v status                     Core, DB, Ollama, and active task summary\n\
       v model list                 List local Ollama models\n\
       v task list                  List recent tasks & states\n\
       v system health              Snapshot CPU, RAM, disk, and uptime\n\
       v shell list                 List detected OS shells (pwsh, ps5, cmd, wsl)\n\
       v proc list                  List currently running tracked terminal processes\n\
       v memory find <query>        Search local SQLite memories\n\
       v dev inspect [path]         Detect project toolchain, git status & commits\n\
       v research \"<question>\"      Quick local research summary (untrusted-safe)\n\
       v ask <natural language>     AI command suggestion preview (NEVER auto-runs)\n\
       v history [query]            Search persisted terminal execution history\n\
       v pipeline list              List built-in safe VCL pipelines\n\
       v pipeline run <name>        Run a built-in pipeline (e.g. project-check)\n\
       v alias list                 List saved VCL aliases\n\
       v alias set <name> <target>  Save a VCL alias\n\
       v alias rm <name>            Delete a VCL alias"
}
