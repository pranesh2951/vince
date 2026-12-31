use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use vince_common::AuraEvent;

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

#[derive(Debug, Clone, Serialize)]
pub struct NativeListenerStatus {
    pub running: bool,
    pub model: String,
    pub recognizer: String,
    pub last_heard: String,
    pub last_confidence: f32,
    pub last_stt_ms: u64,
    pub mic_level: u8,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CalibrateRequest {
    pub phrase: String,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CalibrateResult {
    pub target_phrase: String,
    pub heard: String,
    pub confidence: f32,
    pub stt_ms: u64,
    pub matched: bool,
    pub error: Option<String>,
}

struct ListenerState {
    child: Option<Child>,
    running: bool,
    model: String,
    last_heard: String,
    last_confidence: f32,
    last_stt_ms: u64,
    mic_level: u8,
}

#[derive(Clone)]
pub struct NativeVoiceListener {
    inner: Arc<Mutex<ListenerState>>,
}

impl Default for NativeVoiceListener {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(ListenerState {
                child: None,
                running: false,
                model: "base.en".into(),
                last_heard: String::new(),
                last_confidence: 0.0,
                last_stt_ms: 0,
                mic_level: 0,
            })),
        }
    }
}

fn find_whisper_script() -> PathBuf {
    let primary = PathBuf::from(r"C:\Projects\AI_Agents\vince\scripts\vince_whisper_daemon.py");
    if primary.is_file() {
        return primary;
    }
    PathBuf::from("scripts/vince_whisper_daemon.py")
}

fn find_python_bin() -> String {
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let p313 = PathBuf::from(local)
            .join("Python")
            .join("pythoncore-3.13-64")
            .join("python.exe");
        if p313.is_file() {
            return p313.display().to_string();
        }
    }
    "python".to_string()
}

pub fn whisper_ready() -> bool {
    let script = find_whisper_script();
    if !script.is_file() {
        return false;
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let cache = PathBuf::from(local).join("VINCE").join("whisper_models");
        if cache.is_dir() {
            if let Ok(rd) = std::fs::read_dir(&cache) {
                if rd.flatten().any(|e| {
                    let n = e.file_name().to_string_lossy().to_lowercase();
                    n.contains("base") || n.contains("small")
                }) {
                    return true;
                }
            }
        }
    }
    false
}

impl NativeVoiceListener {
    pub fn status(&self) -> NativeListenerStatus {
        let mut st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(child) = st.child.as_mut() {
            if let Ok(Some(_)) = child.try_wait() {
                st.child = None;
                st.running = false;
                st.mic_level = 0;
            }
        }
        NativeListenerStatus {
            running: st.running,
            model: st.model.clone(),
            recognizer: format!("faster-whisper {} (warm INT8, ~0.76s)", st.model),
            last_heard: st.last_heard.clone(),
            last_confidence: st.last_confidence,
            last_stt_ms: st.last_stt_ms,
            mic_level: st.mic_level,
        }
    }

    pub fn stop(&self) -> bool {
        let mut st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let had = st.child.is_some() || st.running;
        if let Some(mut child) = st.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        st.running = false;
        st.mic_level = 0;
        had
    }

    /// Starts the persistent warm faster-whisper neural STT daemon (`CREATE_NO_WINDOW`).
    /// Streams `VOICE_LEVEL`, `VOICE_SPEECH_START`, and `VOICE_TRANSCRIPT` live over SSE.
    pub fn start(
        &self,
        model_size: Option<&str>,
        events_tx: tokio::sync::broadcast::Sender<AuraEvent>,
    ) -> Result<()> {
        let script = find_whisper_script();
        if !script.is_file() {
            anyhow::bail!("Whisper daemon script not found at {}", script.display());
        }
        let chosen = match model_size.unwrap_or("base.en") {
            "small.en" => "small.en",
            _ => "base.en",
        };
        self.stop();

        let py = find_python_bin();
        let mut child = silent_cmd(&py)
            .args([
                "-u",
                &script.display().to_string(),
                "--mode",
                "listen",
                "--model",
                chosen,
            ])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(Stdio::null())
            .spawn()?;

        let stdout = child.stdout.take();
        {
            let mut st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            st.child = Some(child);
            st.running = true;
            st.model = chosen.to_string();
        }

        let inner_clone = self.inner.clone();
        std::thread::spawn(move || {
            if let Some(out) = stdout {
                let reader = BufReader::new(out);
                for line in reader.lines().map_while(Result::ok) {
                    let mut parts = line.splitn(3, '|');
                    let tag = parts.next().unwrap_or("");
                    let score: f32 = parts.next().unwrap_or("0").parse().unwrap_or(0.0);
                    let rest = parts.next().unwrap_or("").trim().to_string();
                    match tag {
                        "LEVEL" => {
                            let lvl: u8 = rest.parse().unwrap_or(0).min(100);
                            if let Ok(mut st) = inner_clone.lock() {
                                st.mic_level = lvl;
                            }
                        }
                        "SPEECH_START" => {
                            let _ = events_tx.send(AuraEvent::new(
                                "VOICE_SPEECH_START",
                                "voice",
                                "Listening...",
                                "info",
                                None,
                                Some("voice"),
                            ));
                        }
                        "READY" => {
                            let _ = events_tx.send(AuraEvent::new(
                                "VOICE_LISTENING_STARTED",
                                "voice",
                                rest,
                                "ok",
                                None,
                                Some("voice"),
                            ));
                        }
                        "HEARD" if !rest.is_empty() => {
                            // Format: <stt_ms>|<text>
                            let (stt_ms, text) = match rest.split_once('|') {
                                Some((ms_s, t)) => (ms_s.parse::<u64>().unwrap_or(0), t.trim().to_string()),
                                None => (0, rest),
                            };
                            if !text.is_empty() {
                                if let Ok(mut st) = inner_clone.lock() {
                                    st.last_heard = text.clone();
                                    st.last_confidence = score;
                                    st.last_stt_ms = stt_ms;
                                }
                                let _ = events_tx.send(AuraEvent::new(
                                    "VOICE_TRANSCRIPT",
                                    "voice",
                                    format!("{}|{}|{}", score, stt_ms, text),
                                    "info",
                                    None,
                                    Some("voice"),
                                ));
                            }
                        }
                        "ERR" if !rest.is_empty() => {
                            let _ = events_tx.send(AuraEvent::new(
                                "INFERENCE_FAILED",
                                "voice",
                                format!("Whisper STT error: {}", rest),
                                "error",
                                None,
                                Some("voice"),
                            ));
                        }
                        _ => {}
                    }
                }
            }
            if let Ok(mut st) = inner_clone.lock() {
                st.running = false;
                st.child = None;
                st.mic_level = 0;
            }
            let _ = events_tx.send(AuraEvent::new(
                "VOICE_LISTENING_STOPPED",
                "voice",
                "Whisper live listener stopped",
                "info",
                None,
                Some("voice"),
            ));
        });

        Ok(())
    }
}

/// Fast one-shot calibration listen using warm-optimized Whisper `base.en` (~0.76s inference).
pub fn calibrate_listen_once(
    target_phrase: &str,
    timeout_secs: u64,
    model_size: Option<&str>,
) -> CalibrateResult {
    let target = target_phrase.trim().to_string();
    let script = find_whisper_script();
    if !script.is_file() {
        return CalibrateResult {
            target_phrase: target,
            heard: String::new(),
            confidence: 0.0,
            stt_ms: 0,
            matched: false,
            error: Some(format!("Whisper script missing: {}", script.display())),
        };
    }

    let chosen = match model_size.unwrap_or("base.en") {
        "small.en" => "small.en",
        _ => "base.en",
    };
    let timeout = timeout_secs.clamp(4, 15);
    let py = find_python_bin();
    let out = silent_cmd(&py)
        .args([
            "-u",
            &script.display().to_string(),
            "--mode",
            "calibrate",
            "--model",
            chosen,
            "--phrase",
            &target,
            "--timeout",
            &timeout.to_string(),
        ])
        .output();

    let Ok(o) = out else {
        return CalibrateResult {
            target_phrase: target,
            heard: String::new(),
            confidence: 0.0,
            stt_ms: 0,
            matched: false,
            error: Some("Failed to run faster-whisper calibration process.".into()),
        };
    };

    let stdout = String::from_utf8_lossy(&o.stdout);
    let result_line = stdout
        .lines()
        .rev()
        .find(|l| l.starts_with("OK|") || l.starts_with("TIMEOUT|") || l.starts_with("ERR|"))
        .unwrap_or("");
    let mut parts = result_line.splitn(3, '|');
    let tag = parts.next().unwrap_or("ERR");
    let conf: f32 = parts.next().unwrap_or("0").parse().unwrap_or(0.0);
    let rest = parts.next().unwrap_or("").trim().to_string();

    if tag == "ERR" {
        return CalibrateResult {
            target_phrase: target,
            heard: String::new(),
            confidence: 0.0,
            stt_ms: 0,
            matched: false,
            error: Some(if rest.is_empty() {
                String::from_utf8_lossy(&o.stderr).trim().to_string()
            } else {
                rest
            }),
        };
    }
    if tag == "TIMEOUT" || rest.is_empty() {
        return CalibrateResult {
            target_phrase: target,
            heard: String::new(),
            confidence: 0.0,
            stt_ms: 0,
            matched: false,
            error: Some(if rest.is_empty() {
                "No clear speech detected before timeout.".into()
            } else {
                rest
            }),
        };
    }

    let (stt_ms, text) = match rest.split_once('|') {
        Some((ms_s, t)) => (ms_s.parse::<u64>().unwrap_or(0), t.trim().to_string()),
        None => (0, rest),
    };

    let t_norm: Vec<String> = target
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let h_norm = text.to_lowercase();
    let hits = t_norm.iter().filter(|w| h_norm.contains(w.as_str())).count();
    let matched = !t_norm.is_empty() && (hits as f32 / t_norm.len() as f32) >= 0.5;

    CalibrateResult {
        target_phrase: target,
        heard: text,
        confidence: conf,
        stt_ms,
        matched,
        error: None,
    }
}
