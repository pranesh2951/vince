use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;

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

#[derive(Debug, Clone, Deserialize)]
pub struct VoiceActionRequest {
    pub utterance: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct VoiceActionResult {
    pub handled: bool,
    pub action: String,
    pub reply: String,
    pub requires_approval: bool,
    pub scope: String,
}

fn not_handled() -> VoiceActionResult {
    VoiceActionResult {
        handled: false,
        action: String::new(),
        reply: String::new(),
        requires_approval: false,
        scope: String::new(),
    }
}

fn ok_res(action: &str, reply: impl Into<String>) -> VoiceActionResult {
    VoiceActionResult {
        handled: true,
        action: action.to_string(),
        reply: reply.into(),
        requires_approval: false,
        scope: "voice.nav".to_string(),
    }
}

fn gate_res(action: &str, reply: impl Into<String>, scope: &str) -> VoiceActionResult {
    VoiceActionResult {
        handled: true,
        action: action.to_string(),
        reply: reply.into(),
        requires_approval: true,
        scope: scope.to_string(),
    }
}

#[cfg(windows)]
fn launch_target(target: &str) -> bool {
    // Uses ShellExecute via Start-Process with target passed strictly via env var (zero injection).
    silent_cmd("powershell.exe")
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Start-Process -FilePath $env:VINCE_NAV_TARGET",
        ])
        .env("VINCE_NAV_TARGET", target)
        .spawn()
        .is_ok()
}

#[cfg(not(windows))]
fn launch_target(_target: &str) -> bool {
    false
}

#[cfg(windows)]
fn send_media_vk(vk_char: char, repeat: usize) -> bool {
    let script = format!(
        "$ws = New-Object -ComObject WScript.Shell; 1..{} | ForEach-Object {{ $ws.SendKeys([char]{}) }}",
        repeat.clamp(1, 10),
        vk_char as u32
    );
    silent_cmd("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn send_media_vk(_vk_char: char, _repeat: usize) -> bool {
    false
}

#[cfg(windows)]
fn run_shell_app_method(method: &str) -> bool {
    let script = format!("(New-Object -ComObject Shell.Application).{}()", method);
    silent_cmd("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn run_shell_app_method(_method: &str) -> bool {
    false
}

#[cfg(windows)]
fn send_keys(keys: &str) -> bool {
    silent_cmd("powershell.exe")
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(New-Object -ComObject WScript.Shell).SendKeys($env:VINCE_SEND_KEYS)",
        ])
        .env("VINCE_SEND_KEYS", keys)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn send_keys(_keys: &str) -> bool {
    false
}

fn user_folder(name: &str) -> Option<(String, PathBuf)> {
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from)?;
    let (label, path) = match name {
        "desktop" => ("Desktop", home.join("Desktop")),
        "downloads" => ("Downloads", home.join("Downloads")),
        "documents" => ("Documents", home.join("Documents")),
        "pictures" | "photos" => ("Pictures", home.join("Pictures")),
        "videos" => ("Videos", home.join("Videos")),
        "music" => ("Music", home.join("Music")),
        "home" | "user" => ("Home folder", home),
        "projects" | "project" => ("Projects", PathBuf::from(r"C:\Projects")),
        "vince" | "vince folder" => ("VINCE workspace", PathBuf::from(r"C:\Projects\AI_Agents\vince")),
        _ => return None,
    };
    if path.exists() {
        Some((label.to_string(), path))
    } else if name == "desktop" {
        let onedrive = std::env::var_os("USERPROFILE")
            .map(|h| PathBuf::from(h).join("OneDrive").join("Desktop"))?;
        if onedrive.exists() {
            Some(("Desktop".to_string(), onedrive))
        } else {
            None
        }
    } else {
        None
    }
}

fn allowlisted_app(spoken: &str) -> Option<(&'static str, &'static str)> {
    // Explicit allowlist of safe Windows app targets (URI schemes or known binaries).
    let list: &[(&[&str], &str, &str)] = &[
        (&["chrome", "google chrome"], "Google Chrome", "chrome.exe"),
        (&["edge", "microsoft edge", "browser"], "Microsoft Edge", "msedge.exe"),
        (&["firefox"], "Firefox", "firefox.exe"),
        (&["vs code", "vscode", "code", "visual studio code"], "VS Code", "code"),
        (&["cursor"], "Cursor", "cursor"),
        (&["notepad", "notes", "editor"], "Notepad", "notepad.exe"),
        (&["calculator", "calc"], "Calculator", "calc.exe"),
        (&["paint"], "Paint", "mspaint.exe"),
        (&["file explorer", "explorer", "files", "my files"], "File Explorer", "explorer.exe"),
        (&["windows terminal", "terminal"], "Windows Terminal", "wt.exe"),
        (&["powershell"], "PowerShell", "powershell.exe"),
        (&["command prompt", "cmd"], "Command Prompt", "cmd.exe"),
        (&["settings", "system settings", "windows settings"], "Windows Settings", "ms-settings:"),
        (&["task manager", "processes"], "Task Manager", "taskmgr.exe"),
        (&["control panel"], "Control Panel", "control.exe"),
        (&["camera", "webcam"], "Camera", "microsoft.windows.camera:"),
        (&["clock", "timer", "alarm"], "Clock", "ms-clock:"),
        (&["microsoft store", "store"], "Microsoft Store", "ms-windows-store:"),
        (&["spotify"], "Spotify", "spotify:"),
        (&["teams", "microsoft teams"], "Microsoft Teams", "msteams:"),
        (&["outlook", "mail", "email"], "Outlook", "outlookmail:"),
        (&["bluetooth"], "Bluetooth Settings", "ms-settings:bluetooth"),
        (&["wifi", "wi-fi", "network settings"], "Network Settings", "ms-settings:network"),
        (&["display settings", "display"], "Display Settings", "ms-settings:display"),
        (&["sound settings", "audio settings"], "Sound Settings", "ms-settings:sound"),
        (&["windows update"], "Windows Update", "ms-settings:windowsupdate"),
        (&["virtualbox", "virtual box"], "VirtualBox", "VirtualBox.exe"),
    ];
    for (aliases, label, target) in list {
        if aliases.iter().any(|a| spoken == *a || spoken.ends_with(a)) {
            return Some((*label, *target));
        }
    }
    None
}

fn urlencode_simple(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// Lists supported voice navigation categories for UI help display.
pub fn list_voice_nav_examples() -> Vec<&'static str> {
    vec![
        "Open Chrome / Edge / VS Code / Notepad / Calculator / Settings / Task Manager",
        "Open Downloads / Documents / Desktop / Pictures / Projects / VINCE folder",
        "Volume up / Volume down / Mute / Unmute",
        "Play / Pause / Next track / Previous track",
        "Show desktop / Minimize all / Switch window / Take screenshot",
        "Search web for <topic> / Open YouTube / Open GitHub / Open Gmail",
        "Lock screen (instant) · Shutdown / Restart / Sleep (requires approval)",
    ]
}

/// Executes safe, allowlisted Windows laptop navigation intents spoken by the owner.
/// Destructive/power commands NEVER execute automatically — they return `requires_approval: true`.
pub fn execute_voice_action(raw: &str) -> VoiceActionResult {
    let text = raw
        .trim()
        .trim_end_matches(&['.', '!', '?'][..])
        .to_lowercase();
    if text.is_empty() {
        return not_handled();
    }

    // --- 1. Power / Consequential commands -> MANDATORY APPROVAL GATE ---
    if text.contains("shut down") || text.contains("shutdown") || text.contains("power off") {
        return gate_res(
            "system.shutdown",
            "Shutting down the laptop requires your explicit approval in the control panel.",
            "system.power",
        );
    }
    if text.contains("restart") || text.contains("reboot") {
        return gate_res(
            "system.restart",
            "Restarting the laptop requires your explicit approval in the control panel.",
            "system.power",
        );
    }
    if text.contains("sleep laptop") || text == "sleep" || text == "go to sleep" {
        return gate_res(
            "system.sleep",
            "Putting the laptop to sleep requires your explicit approval in the control panel.",
            "system.power",
        );
    }
    if text.contains("delete ") || text.contains("format ") || text.contains("uninstall ") {
        return gate_res(
            "system.destructive",
            "Destructive actions require your explicit approval in the control panel.",
            "filesystem.destructive",
        );
    }

    // --- 2. Screen Lock (safe, reversible security action) ---
    if text == "lock screen" || text == "lock laptop" || text == "lock pc" || text == "lock computer" {
        let ok = silent_cmd("rundll32.exe")
            .args(["user32.dll,LockWorkStation"])
            .spawn()
            .is_ok();
        return if ok {
            ok_res("system.lock", "Locking your screen now.")
        } else {
            ok_res("system.lock", "I could not trigger the screen lock.")
        };
    }

    // --- 3. Volume & Media Control ---
    if text.contains("volume up") || text.contains("louder") || text.contains("increase volume") {
        send_media_vk('\u{00AF}', 5); // VK_VOLUME_UP (0xAF)
        return ok_res("media.volume_up", "Volume increased.");
    }
    if text.contains("volume down") || text.contains("quieter") || text.contains("decrease volume") || text.contains("lower volume") {
        send_media_vk('\u{00AE}', 5); // VK_VOLUME_DOWN (0xAE)
        return ok_res("media.volume_down", "Volume decreased.");
    }
    if text == "mute" || text == "unmute" || text.contains("mute audio") || text.contains("toggle mute") {
        send_media_vk('\u{00AD}', 1); // VK_VOLUME_MUTE (0xAD)
        return ok_res("media.mute", "Audio mute toggled.");
    }
    if text == "play" || text == "pause" || text.contains("play music") || text.contains("pause music") || text.contains("play pause") {
        send_media_vk('\u{00B3}', 1); // VK_MEDIA_PLAY_PAUSE (0xB3)
        return ok_res("media.play_pause", "Playback toggled.");
    }
    if text.contains("next track") || text.contains("next song") || text == "skip" {
        send_media_vk('\u{00B0}', 1); // VK_MEDIA_NEXT_TRACK (0xB0)
        return ok_res("media.next", "Skipping to the next track.");
    }
    if text.contains("previous track") || text.contains("previous song") {
        send_media_vk('\u{00B1}', 1); // VK_MEDIA_PREV_TRACK (0xB1)
        return ok_res("media.prev", "Returning to the previous track.");
    }

    // --- 4. Desktop & Window Navigation ---
    if text.contains("show desktop") || text.contains("minimize all") || text.contains("go to desktop") {
        run_shell_app_method("ToggleDesktop");
        return ok_res("window.desktop", "Toggling desktop view.");
    }
    if text.contains("switch window") || text.contains("next window") || text.contains("alt tab") {
        send_keys("%{TAB}");
        return ok_res("window.switch", "Switching window.");
    }
    if text.contains("screenshot") || text.contains("screen shot") || text.contains("snip") {
        launch_target("ms-screenclip:");
        return ok_res("system.screenshot", "Opening Windows screen snipping tool.");
    }
    if text.contains("minimize window") || text.contains("minimise window") {
        send_keys("% n");
        return ok_res("window.minimize", "Minimizing active window.");
    }

    // --- 5. Web Search & Safe HTTPS Sites ---
    for prefix in ["search web for ", "search google for ", "google ", "search for ", "look up "] {
        if let Some(q) = text.strip_prefix(prefix) {
            let q = q.trim();
            if !q.is_empty() {
                let url = format!("https://www.google.com/search?q={}", urlencode_simple(q));
                launch_target(&url);
                return ok_res("web.search", format!("Searching the web for {}.", q));
            }
        }
    }
    if text.contains("open youtube") {
        launch_target("https://www.youtube.com");
        return ok_res("web.open", "Opening YouTube.");
    }
    if text.contains("open github") {
        launch_target("https://github.com");
        return ok_res("web.open", "Opening GitHub.");
    }
    if text.contains("open gmail") {
        launch_target("https://mail.google.com");
        return ok_res("web.open", "Opening Gmail.");
    }
    if text.contains("open google") {
        launch_target("https://www.google.com");
        return ok_res("web.open", "Opening Google.");
    }

    // --- 6. Open Folder or Allowlisted App ---
    if let Some(rest) = text
        .strip_prefix("open ")
        .or_else(|| text.strip_prefix("launch "))
        .or_else(|| text.strip_prefix("start "))
        .or_else(|| text.strip_prefix("go to "))
    {
        let target = rest
            .trim()
            .trim_start_matches("my ")
            .trim_start_matches("the ")
            .trim_end_matches(" folder")
            .trim_end_matches(" app")
            .trim();

        if let Some((label, path)) = user_folder(target) {
            let ok = launch_target(&path.display().to_string());
            return if ok {
                ok_res(&format!("folder.open:{}", label), format!("Opening {} folder.", label))
            } else {
                ok_res("folder.open", format!("Unable to open {}.", label))
            };
        }

        if let Some((label, exe)) = allowlisted_app(target) {
            let ok = launch_target(exe);
            return if ok {
                ok_res(&format!("app.open:{}", label), format!("Opening {}.", label))
            } else {
                ok_res("app.open", format!("Could not find or launch {}.", label))
            };
        }
    }

    not_handled()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shutdown_and_restart_are_gated() {
        let r1 = execute_voice_action("shut down my laptop");
        assert!(r1.handled && r1.requires_approval);
        let r2 = execute_voice_action("restart computer");
        assert!(r2.handled && r2.requires_approval);
    }

    #[test]
    fn general_question_not_intercepted() {
        let r = execute_voice_action("explain how diodes work");
        assert!(!r.handled);
    }

    #[test]
    fn urlencode_handles_spaces_and_symbols() {
        assert_eq!(urlencode_simple("rust cargo & test"), "rust+cargo+%26+test");
    }
}
