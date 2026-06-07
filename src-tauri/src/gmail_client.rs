// gmail_client.rs
// Typed Rust HTTP client for Gmail API v1 using reqwest.

use serde::Deserialize;

#[derive(Deserialize, Debug, Clone)]
pub struct GmailMessageListResponse {
    pub messages: Option<Vec<GmailMessageRef>>,
    pub next_page_token: Option<String>,
    pub result_size_estimate: Option<i64>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GmailMessageRef {
    pub id: String,
    pub thread_id: String,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GmailMessage {
    pub id: String,
    pub thread_id: String,
    pub label_ids: Option<Vec<String>>,
    pub snippet: Option<String>,
    pub payload: Option<GmailPayload>,
    pub internal_date: Option<String>, // milliseconds since epoch as string
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GmailPayload {
    pub headers: Option<Vec<GmailHeader>>,
    pub body: Option<GmailBody>,
    pub parts: Option<Vec<GmailPart>>,
    pub mime_type: Option<String>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct GmailHeader {
    pub name: String,
    pub value: String,
}

#[derive(Deserialize, Debug, Clone)]
pub struct GmailBody {
    pub data: Option<String>, // base64url-encoded
    pub size: Option<i64>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GmailPart {
    pub mime_type: Option<String>,
    pub body: Option<GmailBody>,
    pub parts: Option<Vec<GmailPart>>, // recursive for multipart
    pub headers: Option<Vec<GmailHeader>>,
}

pub async fn list_message_ids(
    access_token: &str,
    query: Option<&str>,
    max_results: u32,
    page_token: Option<&str>,
) -> Result<GmailMessageListResponse, String> {
    let client = reqwest::Client::new();
    let url = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
    
    let mut query_params = vec![
        ("maxResults", max_results.min(50).to_string()),
    ];
    
    if let Some(q) = query {
        query_params.push(("q", q.to_string()));
    }
    
    if let Some(pt) = page_token {
        query_params.push(("pageToken", pt.to_string()));
    }
    
    let res = client.get(url)
        .header("Authorization", format!("Bearer {}", access_token))
        .query(&query_params)
        .send()
        .await
        .map_err(|e| format!("Failed to send list_message_ids request: {}", e))?;
        
    let status = res.status();
    if !status.is_success() {
        let err_body = res.text().await.unwrap_or_default();
        return Err(format!("list_message_ids failed with status {}: {}", status, err_body));
    }
    
    let list_response: GmailMessageListResponse = res.json()
        .await
        .map_err(|e| format!("Failed to parse message list response: {}", e))?;
        
    Ok(list_response)
}

pub async fn get_message(
    access_token: &str,
    message_id: &str,
    format: &str,
) -> Result<GmailMessage, String> {
    let client = reqwest::Client::new();
    let url = format!("https://gmail.googleapis.com/gmail/v1/users/me/messages/{}", message_id);
    
    let res = client.get(&url)
        .header("Authorization", format!("Bearer {}", access_token))
        .query(&[("format", format)])
        .send()
        .await
        .map_err(|e| format!("Failed to send get_message request for {}: {}", message_id, e))?;
        
    let status = res.status();
    if !status.is_success() {
        let err_body = res.text().await.unwrap_or_default();
        return Err(format!("get_message for {} failed with status {}: {}", message_id, status, err_body));
    }
    
    let message: GmailMessage = res.json()
        .await
        .map_err(|e| format!("Failed to parse message details for {}: {}", message_id, e))?;
        
    Ok(message)
}

pub async fn get_messages_metadata(
    access_token: &str,
    message_ids: &[String],
) -> Result<Vec<GmailMessage>, String> {
    let mut tasks = Vec::new();
    for id in message_ids {
        let token = access_token.to_string();
        let msg_id = id.clone();
        let task = tokio::spawn(async move {
            get_message(&token, &msg_id, "metadata").await
        });
        tasks.push(task);
    }
    
    let mut messages = Vec::new();
    for (idx, task) in tasks.into_iter().enumerate() {
        match task.await {
            Ok(Ok(msg)) => messages.push(msg),
            Ok(Err(e)) => {
                log::error!("Failed to fetch message metadata for {}: {}", message_ids[idx], e);
            }
            Err(e) => {
                log::error!("Task join error for {}: {}", message_ids[idx], e);
            }
        }
    }
    
    Ok(messages)
}

pub async fn send_message(access_token: &str, raw_base64: &str) -> Result<String, String> {
    let client = reqwest::Client::new();
    let url = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
    
    let res = client.post(url)
        .header("Authorization", format!("Bearer {}", access_token))
        .json(&serde_json::json!({ "raw": raw_base64 }))
        .send()
        .await
        .map_err(|e| format!("Failed to send email request: {}", e))?;
        
    let status = res.status();
    if !status.is_success() {
        let err_body = res.text().await.unwrap_or_default();
        return Err(format!("send_message failed with status {}: {}", status, err_body));
    }
    
    #[derive(Deserialize)]
    struct SendResponse {
        id: String,
    }
    
    let send_response: SendResponse = res.json()
        .await
        .map_err(|e| format!("Failed to parse send response: {}", e))?;
        
    Ok(send_response.id)
}

pub async fn modify_labels(
    access_token: &str,
    message_id: &str,
    add_labels: &[String],
    remove_labels: &[String],
) -> Result<(), String> {
    let client = reqwest::Client::new();
    let url = format!("https://gmail.googleapis.com/gmail/v1/users/me/messages/{}/modify", message_id);
    
    let body = serde_json::json!({
        "addLabelIds": add_labels,
        "removeLabelIds": remove_labels,
    });
    
    let res = client.post(&url)
        .header("Authorization", format!("Bearer {}", access_token))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Failed to modify labels request for {}: {}", message_id, e))?;
        
    let status = res.status();
    if !status.is_success() {
        let err_body = res.text().await.unwrap_or_default();
        return Err(format!("modify_labels for {} failed with status {}: {}", message_id, status, err_body));
    }
    
    Ok(())
}

fn decode_base64url(data: &str) -> Result<String, String> {
    use base64::{engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD}, Engine as _};
    
    // Clean whitespace
    let cleaned = data.trim().replace('\n', "").replace('\r', "");
    
    let decoded_bytes = URL_SAFE_NO_PAD.decode(cleaned.as_bytes())
        .or_else(|_| URL_SAFE.decode(cleaned.as_bytes()))
        .map_err(|e| e.to_string())?;
        
    Ok(String::from_utf8_lossy(&decoded_bytes).into_owned())
}

fn walk_parts_helper(part: &GmailPart, html: &mut Option<String>, text: &mut Option<String>) {
    let mime = part.mime_type.as_deref().unwrap_or("");
    if mime == "text/html" && html.is_none() {
        if let Some(body) = &part.body {
            if let Some(data) = &body.data {
                if let Ok(decoded) = decode_base64url(data) {
                    *html = Some(decoded);
                }
            }
        }
    } else if mime == "text/plain" && text.is_none() {
        if let Some(body) = &part.body {
            if let Some(data) = &body.data {
                if let Ok(decoded) = decode_base64url(data) {
                    *text = Some(decoded);
                }
            }
        }
    }

    if let Some(sub_parts) = &part.parts {
        for sub_part in sub_parts {
            walk_parts_helper(sub_part, html, text);
        }
    }
}

pub fn extract_body(message: &GmailMessage) -> (Option<String>, Option<String>) {
    let mut html = None;
    let mut text = None;
    
    if let Some(payload) = &message.payload {
        let mime = payload.mime_type.as_deref().unwrap_or("");
        if mime == "text/html" {
            if let Some(body) = &payload.body {
                if let Some(data) = &body.data {
                    if let Ok(decoded) = decode_base64url(data) {
                        html = Some(decoded);
                    }
                }
            }
        } else if mime == "text/plain" {
            if let Some(body) = &payload.body {
                if let Some(data) = &body.data {
                    if let Ok(decoded) = decode_base64url(data) {
                        text = Some(decoded);
                    }
                }
            }
        }
        
        if let Some(parts) = &payload.parts {
            for part in parts {
                walk_parts_helper(part, &mut html, &mut text);
            }
        }
    }
    
    (html, text)
}

pub fn parse_email_address(raw: &str) -> (Option<String>, String) {
    let raw = raw.trim();
    if let Some(start_idx) = raw.find('<') {
        if let Some(end_idx) = raw.find('>') {
            if start_idx < end_idx {
                let name = raw[..start_idx].trim().to_string();
                let email = raw[start_idx + 1..end_idx].trim().to_string();
                
                let name_clean = if name.starts_with('"') && name.ends_with('"') && name.len() >= 2 {
                    name[1..name.len()-1].to_string()
                } else {
                    name
                };
                
                let opt_name = if name_clean.is_empty() { None } else { Some(name_clean) };
                return (opt_name, email);
            }
        }
    }
    (None, raw.to_string())
}

pub fn classify_category(label_ids: &[String]) -> &'static str {
    if label_ids.iter().any(|l| l == "CATEGORY_PROMOTIONS") {
        "promotions"
    } else if label_ids.iter().any(|l| l == "CATEGORY_UPDATES") {
        "updates"
    } else if label_ids.iter().any(|l| l == "CATEGORY_SOCIAL") {
        "social"
    } else {
        "primary"
    }
}
