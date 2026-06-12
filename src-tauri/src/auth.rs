use std::io::{Read, Write};
use std::net::TcpListener;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;
use crate::token_store::StoredToken;
use std::sync::atomic::{AtomicBool, Ordering};

pub static OAUTH_CANCELLED: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: i64,     // seconds until expiry
    pub token_type: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct GoogleUserInfo {
    pub id: String,
    pub email: String,
    pub name: String,
    pub picture: Option<String>,
}

pub fn generate_pkce_pair() -> (String, String) {
    let mut random_bytes = [0u8; 64];
    rand::thread_rng().fill_bytes(&mut random_bytes);
    let verifier = URL_SAFE_NO_PAD.encode(&random_bytes);
    
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let challenge_bytes = hasher.finalize();
    let challenge = URL_SAFE_NO_PAD.encode(&challenge_bytes);
    
    (verifier, challenge)
}

pub fn build_auth_url(code_challenge: &str, state: &str) -> String {
    let scope = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";
    
    format!(
        "https://accounts.google.com/o/oauth2/v2/auth?\
        client_id={}&\
        redirect_uri={}&\
        response_type=code&\
        scope={}&\
        code_challenge={}&\
        code_challenge_method=S256&\
        state={}&\
        access_type=offline&\
        prompt=consent",
        urlencoding::encode(crate::GOOGLE_CLIENT_ID),
        urlencoding::encode(crate::OAUTH_REDIRECT_URI),
        urlencoding::encode(scope),
        urlencoding::encode(code_challenge),
        urlencoding::encode(state),
    )
}

pub fn wait_for_callback(expected_state: &str) -> Result<String, String> {
    let listener = TcpListener::bind(format!("127.0.0.1:{}", crate::OAUTH_REDIRECT_PORT))
        .map_err(|e| format!("Failed to bind port {}: {}", crate::OAUTH_REDIRECT_PORT, e))?;
    
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    
    let start = std::time::Instant::now();
    let timeout = std::time::Duration::from_secs(120); // 2 minutes timeout
    
    loop {
        if OAUTH_CANCELLED.load(Ordering::Relaxed) {
            OAUTH_CANCELLED.store(false, Ordering::Relaxed);
            return Err("Authentication cancelled by user".to_string());
        }

        if start.elapsed() > timeout {
            return Err("Authentication timed out (2 minutes limit)".to_string());
        }
        
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(5)));
                
                let mut buffer = [0; 2048];
                let bytes_read = stream.read(&mut buffer).map_err(|e| format!("Read error: {}", e))?;
                let request = String::from_utf8_lossy(&buffer[..bytes_read]);
                
                if let Some(first_line) = request.lines().next() {
                    let parts: Vec<&str> = first_line.split_whitespace().collect();
                    if parts.len() >= 2 && parts[0] == "GET" {
                        let path = parts[1];
                        
                        let code = extract_query_param(path, "code");
                        let state = extract_query_param(path, "state");
                        
                        if code.is_none() || state.is_none() {
                            let response = "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html\r\n\r\n<html><body><h2>Error: Missing parameters</h2></body></html>";
                            let _ = stream.write_all(response.as_bytes());
                            return Err("Missing code or state in callback".to_string());
                        }
                        
                        let state_val = state.unwrap();
                        if state_val != expected_state {
                            let response = "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html\r\n\r\n<html><body><h2>Error: State mismatch</h2></body></html>";
                            let _ = stream.write_all(response.as_bytes());
                            return Err(format!("State mismatch: expected {}, got {}", expected_state, state_val));
                        }
                        
                        let code_val = code.unwrap();
                        let body = "<html><body><h2>Axiom Mail: authentication successful. You can close this tab.</h2></body></html>";
                        let response = format!(
                            "HTTP/1.1 200 OK\r\n\
                            Content-Type: text/html\r\n\
                            Content-Length: {}\r\n\
                            Connection: close\r\n\r\n\
                            {}",
                            body.len(),
                            body
                        );
                        let _ = stream.write_all(response.as_bytes());
                        let _ = stream.flush();
                        
                        return Ok(code_val);
                    }
                }
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(e) => {
                return Err(format!("Listener accept error: {}", e));
            }
        }
    }
}

fn extract_query_param(url: &str, param: &str) -> Option<String> {
    let query_start = url.find('?')?;
    let query_string = &url[query_start + 1..];
    for pair in query_string.split('&') {
        let parts: Vec<&str> = pair.split('=').collect();
        if parts.len() == 2 && parts[0] == param {
            return urlencoding::decode(parts[1]).ok().map(|d| d.into_owned());
        }
    }
    None
}

pub fn exchange_code_for_tokens(code: &str, code_verifier: &str) -> Result<TokenResponse, String> {
    let client = reqwest::blocking::Client::new();
    let res = client.post("https://oauth2.googleapis.com/token")
        .form(&[
            ("code", code),
            ("client_id", crate::GOOGLE_CLIENT_ID),
            ("client_secret", crate::GOOGLE_CLIENT_SECRET),
            ("redirect_uri", crate::OAUTH_REDIRECT_URI),
            ("code_verifier", code_verifier),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .map_err(|e| format!("Failed to send token exchange request: {}", e))?;
        
    let status = res.status();
    if !status.is_success() {
        let err_body = res.text().unwrap_or_default();
        return Err(format!("Token exchange failed with status {}: {}", status, err_body));
    }
    
    let token_resp: TokenResponse = res.json()
        .map_err(|e| format!("Failed to parse token response: {}", e))?;
        
    if token_resp.refresh_token.is_none() {
        return Err("No refresh token returned. Revoke permissions from Google Account and retry.".to_string());
    }
    
    Ok(token_resp)
}

pub fn fetch_user_info(access_token: &str) -> Result<GoogleUserInfo, String> {
    let client = reqwest::blocking::Client::new();
    let res = client.get("https://www.googleapis.com/oauth2/v2/userinfo")
        .header("Authorization", format!("Bearer {}", access_token))
        .send()
        .map_err(|e| format!("Failed to send user info request: {}", e))?;
        
    let status = res.status();
    if !status.is_success() {
        let err_body = res.text().unwrap_or_default();
        return Err(format!("User info request failed with status {}: {}", status, err_body));
    }
    
    let user_info: GoogleUserInfo = res.json()
        .map_err(|e| format!("Failed to parse user info: {}", e))?;
        
    Ok(user_info)
}

pub fn run_oauth_flow(app_handle: AppHandle) -> Result<StoredToken, String> {
    let (verifier, challenge) = generate_pkce_pair();
    let state = uuid::Uuid::new_v4().to_string();
    let auth_url = build_auth_url(&challenge, &state);
    
    OAUTH_CANCELLED.store(false, Ordering::Relaxed);
    
    // Open system browser using tauri-plugin-shell
    app_handle.shell().open(&auth_url, None)
        .map_err(|e| format!("Failed to open browser: {}", e))?;
        
    // Wait for the redirect callback
    let code = wait_for_callback(&state)?;
    
    // Exchange callback code for tokens
    let token_response = exchange_code_for_tokens(&code, &verifier)?;
    
    // Fetch user profile info
    let user_info = fetch_user_info(&token_response.access_token)?;
    
    let account_id = uuid::Uuid::new_v4().to_string();
    let expires_at = chrono::Utc::now().timestamp() + token_response.expires_in;
    
    let stored_token = StoredToken {
        account_id,
        access_token: token_response.access_token,
        refresh_token: token_response.refresh_token.unwrap(), // guaranteed by exchange_code_for_tokens
        expires_at,
        email: user_info.email,
        display_name: user_info.name,
        avatar_url: user_info.picture,
    };
    
    // Save to the secure token store
    crate::token_store::save_token(&app_handle, stored_token.clone())?;
    
    Ok(stored_token)
}
