use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StoredToken {
    pub account_id: String,
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,      // Unix timestamp in seconds
    pub email: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TokenRefreshResult {
    pub access_token: String,
    pub expires_at: i64,
}

pub fn save_token(app_handle: &AppHandle, token: StoredToken) -> Result<(), String> {
    let token_val = serde_json::to_value(&token).map_err(|e| e.to_string())?;
    let account_id = token.account_id.clone();
    
    let store = app_handle.store("tokens.dat").map_err(|e| e.to_string())?;
    
    store.set(format!("token_{}", account_id), token_val);

    let mut account_ids: Vec<String> = match store.get("account_ids") {
        Some(val) => serde_json::from_value(val).unwrap_or_default(),
        None => Vec::new(),
    };

    if !account_ids.contains(&account_id) {
        account_ids.push(account_id);
        store.set("account_ids".to_string(), json!(account_ids));
    }

    store.save().map_err(|e| e.to_string())
}

pub fn load_token(app_handle: &AppHandle, account_id: &str) -> Result<StoredToken, String> {
    let store = app_handle.store("tokens.dat").map_err(|e| e.to_string())?;
    
    match store.get(format!("token_{}", account_id)) {
        Some(val) => serde_json::from_value(val).map_err(|e| e.to_string()),
        None => Err("Token not found".to_string()),
    }
}

pub fn load_all_tokens(app_handle: &AppHandle) -> Result<Vec<StoredToken>, String> {
    let store = app_handle.store("tokens.dat").map_err(|e| e.to_string())?;
    
    let account_ids: Vec<String> = match store.get("account_ids") {
        Some(val) => serde_json::from_value(val).unwrap_or_default(),
        None => Vec::new(),
    };

    let mut tokens = Vec::new();
    for id in account_ids {
        match load_token(app_handle, &id) {
            Ok(tok) => tokens.push(tok),
            Err(e) => {
                log::error!("Failed to load token for {}: {}", id, e);
            }
        }
    }
    Ok(tokens)
}

pub fn delete_token(app_handle: &AppHandle, account_id: &str) -> Result<(), String> {
    let store = app_handle.store("tokens.dat").map_err(|e| e.to_string())?;
    
    store.delete(format!("token_{}", account_id));

    let mut account_ids: Vec<String> = match store.get("account_ids") {
        Some(val) => serde_json::from_value(val).unwrap_or_default(),
        None => Vec::new(),
    };

    account_ids.retain(|id| id != account_id);
    store.set("account_ids".to_string(), json!(account_ids));

    store.save().map_err(|e| e.to_string())
}

pub fn refresh_token_if_needed(app_handle: &AppHandle, account_id: &str) -> Result<String, String> {
    let mut token = load_token(app_handle, account_id)?;
    let now = chrono::Utc::now().timestamp();
    
    if token.expires_at - now > 300 {
        return Ok(token.access_token);
    }
    
    // Perform refresh POST request
    let client = reqwest::blocking::Client::new();
    let res = client.post("https://oauth2.googleapis.com/token")
        .form(&[
            ("refresh_token", token.refresh_token.as_str()),
            ("client_id", crate::GOOGLE_CLIENT_ID),
            ("client_secret", crate::GOOGLE_CLIENT_SECRET),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .map_err(|e| format!("Token refresh failed: {}", e))?;
        
    let status = res.status();
    if !status.is_success() {
        let err_body = res.text().unwrap_or_default();
        return Err(format!("Token refresh failed with status {}: {}", status, err_body));
    }
    
    #[derive(serde::Deserialize)]
    struct RefreshResponse {
        access_token: String,
        expires_in: i64,
    }
    
    let refresh_data: RefreshResponse = res.json()
        .map_err(|e| format!("Failed to parse token response: {}", e))?;
        
    token.access_token = refresh_data.access_token.clone();
    token.expires_at = chrono::Utc::now().timestamp() + refresh_data.expires_in;
    
    save_token(app_handle, token)?;
    
    Ok(refresh_data.access_token)
}
