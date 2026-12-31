use anyhow::Result;
use async_trait::async_trait;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use vince_common::ModelInfo;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatTurn {
    pub role: String,
    pub content: String,
}

#[async_trait]
pub trait ModelProvider: Send + Sync {
    async fn health_and_models(&self) -> (bool, Vec<ModelInfo>);
    async fn generate(&self, model: &str, system_prompt: &str, user_prompt: &str) -> Result<String>;
    async fn generate_chat(
        &self,
        model: &str,
        system_prompt: &str,
        turns: &[ChatTurn],
    ) -> Result<String>;
    async fn generate_with_images(
        &self,
        model: &str,
        system_prompt: &str,
        user_prompt: &str,
        images_base64: &[String],
    ) -> Result<String>;
}

#[derive(Clone)]
pub struct OllamaProvider {
    pub base_url: String,
    client: Client,
}

impl OllamaProvider {
    pub fn new(base_url: impl Into<String>) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(90))
            .build()
            .expect("reqwest client");
        Self {
            base_url: base_url.into().trim_end_matches('/').to_string(),
            client,
        }
    }
}

#[derive(Debug, Deserialize)]
struct OllamaTagsResponse {
    #[serde(default)]
    models: Vec<OllamaTagModel>,
}

#[derive(Debug, Deserialize)]
struct OllamaTagModel {
    name: String,
    size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct OllamaChatResponse {
    message: Option<OllamaChatMessage>,
}

#[derive(Debug, Deserialize)]
struct OllamaChatMessage {
    content: String,
}

#[async_trait]
impl ModelProvider for OllamaProvider {
    async fn health_and_models(&self) -> (bool, Vec<ModelInfo>) {
        let url = format!("{}/api/tags", self.base_url);
        let resp = match self.client.get(&url).timeout(Duration::from_secs(3)).send().await {
            Ok(r) if r.status().is_success() => r,
            _ => return (false, vec![]),
        };
        let Ok(parsed) = resp.json::<OllamaTagsResponse>().await else {
            return (true, vec![]);
        };
        let models = parsed
            .models
            .into_iter()
            .map(|m| {
                let size_gb = m.size.map(|s| s as f64 / 1_073_741_824.0);
                let note = match size_gb {
                    Some(g) if g <= 3.0 => "Fast local routing & chat",
                    Some(g) if g <= 5.0 => "Balanced local reasoning",
                    Some(_) => "Heavy — close other apps on 16 GB RAM",
                    None => "Local Ollama model",
                };
                ModelInfo {
                    id: m.name,
                    provider: "ollama".to_string(),
                    size_gb,
                    local: true,
                    available: true,
                    note: note.to_string(),
                }
            })
            .collect();
        (true, models)
    }

    async fn generate(&self, model: &str, system_prompt: &str, user_prompt: &str) -> Result<String> {
        self.generate_with_images(model, system_prompt, user_prompt, &[])
            .await
    }

    async fn generate_chat(
        &self,
        model: &str,
        system_prompt: &str,
        turns: &[ChatTurn],
    ) -> Result<String> {
        let url = format!("{}/api/chat", self.base_url);
        let mut messages = Vec::with_capacity(turns.len() + 1);
        messages.push(serde_json::json!({ "role": "system", "content": system_prompt }));
        for t in turns {
            messages.push(serde_json::json!({ "role": t.role, "content": t.content }));
        }
        let body = serde_json::json!({
            "model": model,
            "stream": false,
            "think": false,
            "messages": messages,
            "options": {
                "temperature": 0.3,
                "num_predict": 512
            }
        });
        let resp = self.client.post(&url).json(&body).send().await?;
        let status = resp.status();
        if !status.is_success() {
            let txt = resp.text().await.unwrap_or_default();
            anyhow::bail!("Ollama error ({}): {}", status, txt);
        }
        let parsed: OllamaChatResponse = resp.json().await?;
        Ok(parsed
            .message
            .map(|m| m.content)
            .unwrap_or_else(|| "".to_string()))
    }

    async fn generate_with_images(
        &self,
        model: &str,
        system_prompt: &str,
        user_prompt: &str,
        images_base64: &[String],
    ) -> Result<String> {
        let url = format!("{}/api/chat", self.base_url);
        let mut user_msg = serde_json::json!({
            "role": "user",
            "content": user_prompt
        });
        if !images_base64.is_empty() {
            user_msg["images"] = serde_json::json!(images_base64);
        }
        let body = serde_json::json!({
            "model": model,
            "stream": false,
            "think": false,
            "messages": [
                { "role": "system", "content": system_prompt },
                user_msg
            ],
            "options": {
                "temperature": 0.3,
                "num_predict": 384
            }
        });
        let resp = self.client.post(&url).json(&body).send().await?;
        let status = resp.status();
        if !status.is_success() {
            let txt = resp.text().await.unwrap_or_default();
            anyhow::bail!("Ollama error ({}): {}", status, txt);
        }
        let parsed: OllamaChatResponse = resp.json().await?;
        Ok(parsed
            .message
            .map(|m| m.content)
            .unwrap_or_else(|| "".to_string()))
    }
}

/// Chooses the best local model honoring user preference, privacy, and 16 GB RAM constraints.
pub fn select_local_model(requested: Option<&str>, available: &[ModelInfo], intent: &str) -> Option<String> {
    if let Some(req) = requested.filter(|s| !s.is_empty()) {
        if available.iter().any(|m| m.id == req) {
            return Some(req.to_string());
        }
    }
    let preferred = match intent {
        "chat.quick" | "system.status" => ["qwen3.5:2b", "qwen3.5:4b"],
        _ => ["qwen3.5:4b", "qwen3.5:2b"],
    };
    for cand in preferred {
        if available.iter().any(|m| m.id == cand) {
            return Some(cand.to_string());
        }
    }
    available.first().map(|m| m.id.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routing_picks_smallest_for_quick_and_balanced_for_reasoning() {
        let models = vec![
            ModelInfo { id: "qwen3.5:2b".into(), provider: "ollama".into(), size_gb: Some(2.5), local: true, available: true, note: "".into() },
            ModelInfo { id: "qwen3.5:4b".into(), provider: "ollama".into(), size_gb: Some(3.1), local: true, available: true, note: "".into() },
        ];
        assert_eq!(select_local_model(None, &models, "system.status").as_deref(), Some("qwen3.5:2b"));
        assert_eq!(select_local_model(None, &models, "general.reasoning").as_deref(), Some("qwen3.5:4b"));
        assert_eq!(select_local_model(Some("qwen3.5:2b"), &models, "general.reasoning").as_deref(), Some("qwen3.5:2b"));
    }
}
