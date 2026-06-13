// openrouter_client.rs
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ChatMessage {
    pub role: String,    // "system" | "user" | "assistant"
    pub content: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct ChatRequest {
    pub model: String,
    pub messages: Vec<ChatMessage>,
    pub max_tokens: u32,
    pub temperature: f32,
}

#[derive(Deserialize, Clone, Debug)]
pub struct ChatChoice {
    pub message: ChatMessage,
    pub finish_reason: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct ChatUsage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub total_tokens: u32,
}

#[derive(Deserialize, Clone, Debug)]
pub struct ChatResponse {
    pub choices: Vec<ChatChoice>,
    pub usage: Option<ChatUsage>,
}

pub async fn complete(api_key: &str, request: ChatRequest) -> Result<String, String> {
    let client = reqwest::Client::new();
    let res = client.post("https://openrouter.ai/api/v1/chat/completions")
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .header("HTTP-Referer", "https://axiommail.app")
        .header("X-Title", "Axiom Mail")
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Network error querying OpenRouter: {}", e))?;

    let status = res.status();
    if !status.is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(format!("OpenRouter error: {} — {}", status, body));
    }

    let resp_data: ChatResponse = res.json()
        .await
        .map_err(|e| format!("Failed to parse OpenRouter response: {}", e))?;

    if resp_data.choices.is_empty() {
        return Err("Empty response from OpenRouter".to_string());
    }

    Ok(resp_data.choices[0].message.content.clone())
}

pub async fn classify_importance(
    api_key: &str,
    model: &str,
    from_email: &str,
    from_name: Option<&str>,
    subject: &str,
    snippet: &str,
) -> Result<bool, String> {
    let system_msg = "You are an email importance classifier. Given an email's sender, subject, and preview, \
                      respond with exactly one word: IMPORTANT or NOT_IMPORTANT. \
                      An email is IMPORTANT if it requires a human response, contains time-sensitive information, \
                      is from a known person (not a newsletter or automated system), or contains financial, \
                      legal, or medical information. Everything else is NOT_IMPORTANT.".to_string();

    let from_display = match from_name {
        Some(name) => format!("{} <{}>", name, from_email),
        None => from_email.to_string(),
    };

    let user_msg = format!(
        "From: {}\nSubject: {}\nPreview: {}",
        from_display, subject, snippet
    );

    let request = ChatRequest {
        model: model.to_string(),
        messages: vec![
            ChatMessage { role: "system".to_string(), content: system_msg },
            ChatMessage { role: "user".to_string(), content: user_msg },
        ],
        max_tokens: 10,
        temperature: 0.0,
    };

    match complete(api_key, request).await {
        Ok(reply) => {
            let reply_upper = reply.to_uppercase();
            if reply_upper.contains("IMPORTANT") && !reply_upper.contains("NOT_IMPORTANT") {
                Ok(true)
            } else {
                Ok(false)
            }
        }
        Err(e) => {
            log::error!("AI Importance Classifier failed: {}. Failing open.", e);
            Ok(true) // Fail open
        }
    }
}

pub async fn generate_draft_reply(
    api_key: &str,
    model: &str,
    thread_context: &str,
    account_email: &str,
) -> Result<String, String> {
    let system_msg = format!(
        "You are a helpful email assistant. Generate a concise, professional reply to the email thread below.\n\
         The reply is from {}.\n\
         Write only the body of the reply — no subject line, no \"Subject:\", no greeting like \"Dear X\" unless the original was formal.\n\
         Match the tone of the original email (casual if casual, formal if formal).\n\
         Keep it under 150 words unless more detail is clearly needed.\n\
         Do not add a sign-off or signature — the user will add their own.",
        account_email
    );

    let request = ChatRequest {
        model: model.to_string(),
        messages: vec![
            ChatMessage { role: "system".to_string(), content: system_msg },
            ChatMessage { role: "user".to_string(), content: thread_context.to_string() },
        ],
        max_tokens: 500,
        temperature: 0.7,
    };

    complete(api_key, request).await
}
