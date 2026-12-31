use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use vince_model_router::{ModelProvider, OllamaProvider};
use vince_security::redact_secrets;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainConfigPublic {
    pub mode: String, // "local" | "api"
    pub api_base_url: String,
    pub api_model: String,
    pub api_key_configured: bool,
    pub api_key_masked: String,
}

#[derive(Debug, Clone, Default)]
pub struct BrainConfig {
    pub mode: String, // "local" | "api"
    pub api_base_url: String,
    pub api_model: String,
    pub api_key: String, // kept in memory only — never returned unmasked
}

impl BrainConfig {
    pub fn default_local() -> Self {
        Self {
            mode: "local".into(),
            api_base_url: "https://api.openai.com/v1".into(),
            api_model: "gpt-4o-mini".into(),
            api_key: String::new(),
        }
    }

    pub fn to_public(&self) -> BrainConfigPublic {
        let masked = if self.api_key.is_empty() {
            String::new()
        } else if self.api_key.len() <= 8 {
            "****".into()
        } else {
            format!(
                "{}****{}",
                &self.api_key[..4],
                &self.api_key[self.api_key.len() - 4..]
            )
        };
        BrainConfigPublic {
            mode: if self.mode == "api" && !self.api_key.is_empty() {
                "api".into()
            } else {
                "local".into()
            },
            api_base_url: self.api_base_url.clone(),
            api_model: self.api_model.clone(),
            api_key_configured: !self.api_key.is_empty(),
            api_key_masked: masked,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateBrainConfigRequest {
    pub mode: String, // "local" | "api"
    #[serde(default)]
    pub api_base_url: Option<String>,
    #[serde(default)]
    pub api_model: Option<String>,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub clear_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct N8nConfig {
    pub webhook_url: String,
    pub last_status: String,
}

impl Default for N8nConfig {
    fn default() -> Self {
        Self {
            webhook_url: "http://127.0.0.1:5678/webhook/vince-gateway".into(),
            last_status: "Pre-wired to local n8n (127.0.0.1:5678)".into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateN8nConfigRequest {
    pub webhook_url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct N8nTriggerRequest {
    pub workflow_name: String,
    #[serde(default)]
    pub payload: serde_json::Value,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EmotionRequest {
    pub text: String,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EmotionResponse {
    pub mood: String,
    pub tone: String,
    pub empathy_note: String,
    pub suggestion: String,
    pub prompt_starter: String,
    pub source: String, // "ollama" | "local-heuristic"
}

/// Validates an n8n webhook URL: allows localhost `http://127.0.0.1` / `http://localhost`
/// (standard self-hosted n8n default port 5678) OR public `https://` webhooks only.
pub fn validate_n8n_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| anyhow!("Invalid webhook URL format"))?;
    let host = parsed.host_str().unwrap_or("").to_lowercase();
    let is_local_n8n = parsed.scheme() == "http" && (host == "127.0.0.1" || host == "localhost");
    let is_https = parsed.scheme() == "https";
    if !is_local_n8n && !is_https {
        return Err(anyhow!(
            "Only local n8n (http://127.0.0.1:5678/...) or public https:// webhooks are allowed."
        ));
    }
    // Block cloud metadata endpoints
    if host == "169.254.169.254" || host == "metadata.google.internal" {
        return Err(anyhow!("Blocked metadata endpoint."));
    }
    Ok(trimmed.to_string())
}

/// Fires an approved n8n webhook POST request with 10s timeout.
pub async fn trigger_n8n_webhook(
    webhook_url: &str,
    workflow_name: &str,
    payload: &serde_json::Value,
) -> Result<(u16, String)> {
    let url = validate_n8n_url(webhook_url)?;
    if url.is_empty() {
        return Err(anyhow!("No n8n webhook URL configured yet."));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let body = serde_json::json!({
        "source": "VINCE",
        "workflow": workflow_name,
        "payload": payload,
    });
    let resp = client.post(&url).json(&body).send().await?;
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    let safe = redact_secrets(&text.chars().take(600).collect::<String>());
    Ok((status, safe))
}

/// Tests an OpenAI-compatible external API key ONLY when the user explicitly opts into API Brain mode.
pub async fn call_external_api_chat(
    cfg: &BrainConfig,
    system_prompt: &str,
    user_prompt: &str,
) -> Result<String> {
    if cfg.api_key.trim().is_empty() {
        return Err(anyhow!("API key is not configured."));
    }
    let base = cfg.api_base_url.trim().trim_end_matches('/');
    let url = format!("{}/chat/completions", base);
    let parsed = reqwest::Url::parse(&url).map_err(|_| anyhow!("Invalid API base URL"))?;
    let host = parsed.host_str().unwrap_or("").to_lowercase();
    if parsed.scheme() != "https" && host != "127.0.0.1" && host != "localhost" {
        return Err(anyhow!("API base URL must use https:// (or local loopback)."));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()?;
    let resp = client
        .post(&url)
        .bearer_auth(cfg.api_key.trim())
        .json(&serde_json::json!({
            "model": cfg.api_model,
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_prompt }
            ],
            "temperature": 0.4,
            "max_tokens": 512
        }))
        .send()
        .await?;
    if !resp.status().is_success() {
        let code = resp.status();
        let err_txt = resp.text().await.unwrap_or_default();
        return Err(anyhow!(
            "API HTTP {}: {}",
            code,
            redact_secrets(&err_txt.chars().take(240).collect::<String>())
        ));
    }
    let val: serde_json::Value = resp.json().await?;
    let content = val["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_string();
    Ok(content)
}

/// Fast local Emotion & Supportive Suggestion engine.
/// Uses local Ollama when online for nuanced replies, with an instant deterministic heuristic fallback.
pub async fn analyze_emotion_suggestion(
    ollama: &OllamaProvider,
    text: &str,
    preferred_model: Option<&str>,
) -> EmotionResponse {
    let lower = text.to_lowercase();
    let (h_mood, h_tone, h_emp, h_sug, h_starter) = if lower.contains("stress")
        || lower.contains("overwhelm")
        || lower.contains("anxious")
        || lower.contains("tired")
        || lower.contains("exhaust")
    {
        (
            "Overloaded",
            "Calm & Grounded",
            "It sounds like you have a lot on your plate right now. Let's slow down and take one small step at a time.",
            "Try a 2-minute reset, drop non-urgent tasks, and pick just ONE high-impact action for the next 20 minutes.",
            "Help me break my current task into 3 tiny stress-free steps",
        )
    } else if lower.contains("frustrat")
        || lower.contains("angry")
        || lower.contains("stuck")
        || lower.contains("fail")
        || lower.contains("error")
        || lower.contains("hate")
    {
        (
            "Frustrated",
            "Steady & Solution-Focused",
            "Getting stuck repeatedly is genuinely frustrating — you're not imagining it, and we can untangle this cleanly.",
            "Step back from the failing line for 30 seconds, isolate the exact root error, and run one clean hypothesis test.",
            "Help me debug calmly and find the single smallest cause",
        )
    } else if lower.contains("happy")
        || lower.contains("excited")
        || lower.contains("proud")
        || lower.contains("great")
        || lower.contains("awesome")
        || lower.contains("good")
    {
        (
            "Energized",
            "Encouraging & Momentum-Driven",
            "That's great energy — moments like this are ideal for locking in real progress.",
            "Capture what worked while it's fresh in Memory, then ride this momentum on your most creative goal.",
            "Save this win to my Memory and suggest my next bold step",
        )
    } else if lower.contains("sad")
        || lower.contains("lonely")
        || lower.contains("down")
        || lower.contains("bored")
    {
        (
            "Low Energy",
            "Warm & Supportive",
            "I hear you. Low-energy moments happen to everyone, and you don't have to force peak productivity right now.",
            "Pick one gentle, low-friction win — learning something curious, listening to music, or organizing one small folder.",
            "Give me one light, interesting idea to spark my curiosity",
        )
    } else {
        (
            "Focused",
            "Clear & Partner-like",
            "Checking in with you — staying steady and clear gives you the strongest leverage today.",
            "Clarify your top 1 priority right now and let me handle lookups, notes, or automation drafts beside you.",
            "Plan a focused 45-minute sprint for my main goal",
        )
    };

    // Try local Ollama for a tailored suggestion (keeps text 100% local)
    let (online, models) = ollama.health_and_models().await;
    if online {
        if let Some(m) =
            vince_model_router::select_local_model(preferred_model, &models, "chat.quick")
        {
            let sys = "You are VINCE's Emotion Suggestion companion. Reply ONLY with compact JSON: \
                       {\"mood\":\"1-2 words\",\"tone\":\"2-3 words\",\"empathy_note\":\"1 warm sentence\",\
                       \"suggestion\":\"1 practical actionable suggestion\",\"prompt_starter\":\"short command user can click\"}. \
                       No markdown, no extra text.";
            if let Ok(raw) = ollama.generate(&m, sys, text).await {
                let cleaned = raw
                    .trim()
                    .trim_start_matches("```json")
                    .trim_start_matches("```")
                    .trim_end_matches("```")
                    .trim();
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(cleaned) {
                    let mood = v.get("mood").and_then(|x| x.as_str()).unwrap_or(h_mood).trim();
                    let tone = v.get("tone").and_then(|x| x.as_str()).unwrap_or(h_tone).trim();
                    let empathy_note = v
                        .get("empathy_note")
                        .and_then(|x| x.as_str())
                        .unwrap_or(h_emp)
                        .trim();
                    let suggestion = v
                        .get("suggestion")
                        .and_then(|x| x.as_str())
                        .unwrap_or(h_sug)
                        .trim();
                    let prompt_starter = v
                        .get("prompt_starter")
                        .and_then(|x| x.as_str())
                        .unwrap_or(h_starter)
                        .trim();
                    if !empathy_note.is_empty() && !suggestion.is_empty() {
                        return EmotionResponse {
                            mood: mood.into(),
                            tone: tone.into(),
                            empathy_note: empathy_note.into(),
                            suggestion: suggestion.into(),
                            prompt_starter: prompt_starter.into(),
                            source: format!("ollama:{}", m),
                        };
                    }
                }
            }
        }
    }

    EmotionResponse {
        mood: h_mood.into(),
        tone: h_tone.into(),
        empathy_note: h_emp.into(),
        suggestion: h_sug.into(),
        prompt_starter: h_starter.into(),
        source: "local-heuristic".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn n8n_allows_local_and_https_blocks_metadata() {
        assert!(validate_n8n_url("http://127.0.0.1:5678/webhook/vince").is_ok());
        assert!(validate_n8n_url("https://n8n.example.com/webhook/abc").is_ok());
        assert!(validate_n8n_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_n8n_url("http://evil.example.com/hook").is_err());
    }

    #[test]
    fn brain_config_masks_api_key() {
        let mut cfg = BrainConfig::default_local();
        cfg.api_key = "sk-test-1234567890abcd".into();
        let pub_cfg = cfg.to_public();
        assert!(pub_cfg.api_key_configured);
        assert!(!pub_cfg.api_key_masked.contains("1234567890"));
        assert!(pub_cfg.api_key_masked.contains("****"));
    }
}
