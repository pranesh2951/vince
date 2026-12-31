use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum SecurityError {
    #[error("Blanket or unauthorized path denied: {0}")]
    PathDenied(String),
    #[error("Prompt validation failed: {0}")]
    InvalidInput(String),
}

#[derive(Debug, Clone)]
pub struct ApprovalRequirement {
    pub action: String,
    pub scope: String,
    pub reason: String,
    pub risk: &'static str,
}

/// Validates user prompts for length and empty input.
pub fn validate_prompt(prompt: &str) -> Result<String, SecurityError> {
    let trimmed = prompt.trim();
    if trimmed.is_empty() {
        return Err(SecurityError::InvalidInput("Prompt cannot be empty".into()));
    }
    if trimmed.chars().count() > 8_000 {
        return Err(SecurityError::InvalidInput(
            "Prompt exceeds 8,000 character safety limit".into(),
        ));
    }
    Ok(trimmed.to_string())
}

/// Checks whether a requested action requires explicit human approval.
/// VINCE never auto-executes destructive, external, or credential-bearing operations.
pub fn evaluate_approval_need(prompt: &str, attachments: &[String]) -> Option<ApprovalRequirement> {
    let lower = prompt.to_lowercase();

    let high_risk_terms: &[(&str, &str, &str)] = &[
        ("delete ", "filesystem.delete", "Request mentions deleting data."),
        ("remove ", "filesystem.delete", "Request mentions removing files or items."),
        ("format ", "system.destructive", "Request mentions formatting storage."),
        ("uninstall ", "system.modify", "Request mentions uninstalling software."),
        ("install ", "system.modify", "Request mentions installing consequential software."),
        ("registry", "system.modify", "Request mentions modifying system configuration."),
        ("deploy ", "cloud.deploy", "Request mentions deploying infrastructure or code."),
        ("provision ", "cloud.paid", "Request mentions creating cloud resources."),
        ("aws ", "cloud.external", "Request mentions AWS account or cloud operations."),
        ("send email", "comms.external", "Request mentions sending an external message."),
        ("send message", "comms.external", "Request mentions sending an external message."),
        ("upload ", "network.exfiltration_check", "Request mentions uploading data externally."),
        ("purchase", "finance.action", "Request mentions making a purchase."),
    ];

    for (term, scope, reason) in high_risk_terms {
        if lower.contains(term) {
            return Some(ApprovalRequirement {
                action: format!("Execute request matching '{}'", term.trim()),
                scope: (*scope).to_string(),
                reason: (*reason).to_string(),
                risk: "high",
            });
        }
    }

    // Flag sensitive attachment extensions (.env, .pem, .key)
    for name in attachments {
        let nl = name.to_lowercase();
        if nl.ends_with(".env") || nl.ends_with(".pem") || nl.ends_with(".key") || nl.contains("secret") || nl.contains("credential") {
            return Some(ApprovalRequirement {
                action: format!("Access sensitive attachment '{}'", name),
                scope: "secrets.access".to_string(),
                reason: "Sensitive file extension or keyword detected; explicit approval required.".to_string(),
                risk: "high",
            });
        }
    }

    None
}

/// Checks if a target path is strictly within an explicitly authorized allowlist folder.
pub fn ensure_path_authorized(target: &Path, allowlist: &[PathBuf]) -> Result<PathBuf, SecurityError> {
    let canon_target = std::fs::canonicalize(target)
        .map_err(|_| SecurityError::PathDenied(target.display().to_string()))?;

    for allowed in allowlist {
        if let Ok(canon_allowed) = std::fs::canonicalize(allowed) {
            if canon_target.starts_with(&canon_allowed) {
                return Ok(canon_target);
            }
        }
    }
    Err(SecurityError::PathDenied(canon_target.display().to_string()))
}

/// Blocks blanket root drives and sensitive Windows OS directories from being added to the allowlist.
pub fn validate_grant_folder(path: &Path) -> Result<PathBuf, SecurityError> {
    let canon = std::fs::canonicalize(path)
        .map_err(|_| SecurityError::PathDenied(format!("Folder does not exist: {}", path.display())))?;
    if !canon.is_dir() {
        return Err(SecurityError::PathDenied("Path is not a directory".into()));
    }
    let s = canon.to_string_lossy().to_lowercase();
    let stripped = s.trim_start_matches(r"\\?\");
    // Block root drive grants like "c:\" or "d:\"
    if stripped.len() <= 3 && stripped.ends_with('\\') {
        return Err(SecurityError::PathDenied(
            "Blanket root drive access is prohibited. Select a specific subfolder.".into(),
        ));
    }
    let blocked_prefixes = [
        r"c:\windows",
        r"c:\program files",
        r"c:\program files (x86)",
        r"c:\programdata",
    ];
    for p in blocked_prefixes {
        if stripped == p || stripped.starts_with(&format!(r"{}\", p)) {
            return Err(SecurityError::PathDenied(
                "Granting access to protected Windows system directories is prohibited.".into(),
            ));
        }
    }
    Ok(canon)
}

/// Checks if a filename is sensitive and must be skipped during indexing.
pub fn is_sensitive_filename(path: &Path) -> bool {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    matches!(ext.as_str(), "env" | "pem" | "key" | "pfx" | "p12" | "kdbx")
        || name.contains("secret")
        || name.contains("credential")
        || name.contains("password")
        || name.contains("id_rsa")
        || name.starts_with(".env")
}

/// Blocks SSRF attempts targeting localhost, loopback, RFC1918 private, link-local,
/// ULA IPv6, IPv4-mapped IPv6, integer/hex IP forms, and userinfo (`@`) bypasses.
pub fn validate_research_url(raw_url: &str) -> Result<String, SecurityError> {
    let trimmed = raw_url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err(SecurityError::InvalidInput(
            "Only http:// and https:// URLs are permitted".into(),
        ));
    }
    let after_scheme = trimmed.split_once("://").map(|(_, r)| r).unwrap_or("");
    let authority = after_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(SecurityError::PathDenied(
            "Invalid URL authority or embedded credentials rejected (SSRF protection).".into(),
        ));
    }

    let host_raw = if let Some(rest) = authority.strip_prefix('[') {
        let Some((ipv6, _after)) = rest.split_once(']') else {
            return Err(SecurityError::InvalidInput("Malformed IPv6 URL host".into()));
        };
        ipv6
    } else {
        authority.split(':').next().unwrap_or("")
    };

    let host = host_raw.trim_end_matches('.').to_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return Err(SecurityError::PathDenied(
            "Blocked private or loopback hostname (SSRF protection).".into(),
        ));
    }

    // Reject single-token integer/hex/octal IP representations (e.g. 2130706433, 0x7f000001).
    if host.starts_with("0x") || (!host.contains('.') && !host.contains(':') && host.chars().all(|c| c.is_ascii_digit())) {
        return Err(SecurityError::PathDenied(
            "Blocked non-standard numeric IP host (SSRF protection).".into(),
        ));
    }

    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        if is_blocked_ip(ip) {
            return Err(SecurityError::PathDenied(
                "Blocked private, loopback, or link-local IP (SSRF protection).".into(),
            ));
        }
    } else if host.split('.').count() == 4
        && host.split('.').all(|seg| !seg.is_empty() && (seg.starts_with("0x") || seg.chars().all(|c| c.is_ascii_digit())))
    {
        // Reject ambiguous dotted octal/hex IPv4 literals (e.g. 0177.0.0.1 or 127.0x0.0.1)
        return Err(SecurityError::PathDenied(
            "Blocked ambiguous IPv4 literal (SSRF protection).".into(),
        ));
    }

    Ok(trimmed.to_string())
}

fn is_blocked_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1])) // CGNAT 100.64.0.0/10
        }
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_blocked_ip(std::net::IpAddr::V4(mapped));
            }
            let seg0 = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg0 & 0xfe00) == 0xfc00 // fc00::/7 ULA
                || (seg0 & 0xffc0) == 0xfe80 // fe80::/10 link-local
        }
    }
}

/// Checks if a terminal command requires explicit human approval before execution.
/// Any elevated/admin command always requires approval.
pub fn terminal_requires_approval(command: &str, elevated: bool) -> Option<&'static str> {
    if elevated {
        return Some("Administrative (UAC-elevated) execution always requires explicit approval.");
    }
    let l = command.to_lowercase();
    let risky: &[(&str, &str)] = &[
        ("remove-item", "Destructive file deletion command (Remove-Item)."),
        ("rm ", "Destructive file deletion command (rm)."),
        ("del ", "Destructive file deletion command (del)."),
        ("rmdir", "Destructive directory deletion command (rmdir)."),
        ("format-", "Storage formatting command detected."),
        ("diskpart", "Disk partitioning command detected."),
        ("stop-process", "Process termination command detected."),
        ("taskkill", "Process termination command detected."),
        ("set-service", "Windows service modification command detected."),
        ("disable-", "System disable command detected."),
        ("enable-", "System enable command detected."),
        ("reg ", "Windows Registry command detected."),
        ("netsh", "Network configuration command detected."),
        ("shutdown", "System shutdown/restart command detected."),
        ("restart-computer", "System restart command detected."),
        ("invoke-expression", "Dynamic code execution (Invoke-Expression)."),
        ("iex ", "Dynamic code execution (iex)."),
        ("start-process", "Spawns an external process (Start-Process)."),
        ("winget install", "Software installation command."),
        ("winget uninstall", "Software uninstall command."),
        ("npm install -g", "Global package installation."),
        ("pip install", "Package installation command."),
        ("set-executionpolicy", "PowerShell execution policy change."),
    ];
    for (pat, reason) in risky {
        if l.contains(pat) {
            return Some(reason);
        }
    }
    None
}

/// Redacts common credential & API token patterns from logs, terminal outputs, or memory entries.
pub fn redact_secrets(text: &str) -> String {
    let lower = text.to_lowercase();
    let has_keyword = lower.contains("api_key=")
        || lower.contains("apikey=")
        || lower.contains("bearer ")
        || lower.contains("secret=")
        || lower.contains("password=")
        || lower.contains("token=")
        || lower.contains("akia")
        || lower.contains("-----begin ")
        || lower.contains("ghp_")
        || lower.contains("gho_")
        || lower.contains("github_pat_")
        || lower.contains("xoxb-")
        || lower.contains("xoxp-")
        || lower.contains("aiza");

    // Catch standalone OpenAI/Anthropic/OpenRouter-style `sk-` keys without false-positiving words like "disk-space".
    let has_sk_key = lower.match_indices("sk-").any(|(idx, _)| {
        let preceded_by_word = idx > 0
            && lower.as_bytes()[idx - 1].is_ascii_alphanumeric();
        if preceded_by_word {
            return false;
        }
        let rest = &text[idx + 3..];
        let tok_len = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .count();
        tok_len >= 12
    });

    if has_keyword || has_sk_key {
        return "[REDACTED — possible credential pattern detected]".to_string();
    }
    text.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn high_risk_prompts_require_approval() {
        assert!(evaluate_approval_need("Please delete temp files", &[]).is_some());
        assert!(evaluate_approval_need("Deploy this to AWS now", &[]).is_some());
        assert!(evaluate_approval_need("Explain Zener diodes", &[]).is_none());
    }

    #[test]
    fn sensitive_attachment_triggers_gate() {
        let ap = evaluate_approval_need("Read this file", &["atlas-credentials.env".into()]);
        assert!(ap.is_some());
        assert_eq!(ap.unwrap().scope, "secrets.access");
    }

    #[test]
    fn redact_catches_tokens() {
        assert!(redact_secrets("Authorization: Bearer sk-12345").contains("REDACTED"));
        assert!(redact_secrets("echo sk-1234567890abcdefghijklmnop").contains("REDACTED"));
        assert!(redact_secrets("secret=sk-ABCDEF123456789012345678").contains("REDACTED"));
        assert!(redact_secrets("ghp_1234567890abcdefghij").contains("REDACTED"));
        assert!(redact_secrets("AIzaSyDUMMYKEY1234567890").contains("REDACTED"));
        assert_eq!(redact_secrets("check disk-space-remaining"), "check disk-space-remaining");
        assert_eq!(redact_secrets("Normal study note"), "Normal study note");
    }

    #[test]
    fn path_allowlist_blocks_unauthorized_dir() {
        let cwd = std::env::temp_dir();
        let outside = Path::new("C:\\Windows\\System32");
        if outside.exists() {
            assert!(ensure_path_authorized(outside, &[cwd]).is_err());
        }
    }

    #[test]
    fn grant_folder_blocks_root_and_windows() {
        assert!(validate_grant_folder(Path::new("C:\\")).is_err());
        assert!(validate_grant_folder(Path::new("C:\\Windows")).is_err());
    }

    #[test]
    fn ssrf_blocks_loopback_and_metadata() {
        assert!(validate_research_url("http://127.0.0.1:8787/api/health").is_err());
        assert!(validate_research_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_research_url("http://localhost:11434/api/tags").is_err());
        assert!(validate_research_url("http://[::1]:8787/api/health").is_err());
        assert!(validate_research_url("http://user:pass@127.0.0.1:8787/").is_err());
        assert!(validate_research_url("http://172.20.0.1/admin").is_err());
        assert!(validate_research_url("http://[fc00::1]/").is_err());
        assert!(validate_research_url("http://[::ffff:127.0.0.1]/").is_err());
        assert!(validate_research_url("http://2130706433/").is_err());
        assert!(validate_research_url("http://0177.0.0.1/").is_err());
        assert!(validate_research_url("https://example.com/docs").is_ok());
    }

    #[test]
    fn sensitive_filenames_skipped() {
        assert!(is_sensitive_filename(Path::new("atlas-credentials.env")));
        assert!(is_sensitive_filename(Path::new("neo.pem")));
        assert!(!is_sensitive_filename(Path::new("notes.md")));
    }

    #[test]
    fn terminal_gate_blocks_admin_and_destructive() {
        assert!(terminal_requires_approval("Get-Date", true).is_some());
        assert!(terminal_requires_approval("Remove-Item foo.txt", false).is_some());
        assert!(terminal_requires_approval("reg delete HKLM\\foo", false).is_some());
        assert!(terminal_requires_approval("Get-Date", false).is_none());
        assert!(terminal_requires_approval("git status", false).is_none());
    }
}
