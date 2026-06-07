// commands.rs
use serde::Serialize;
use tauri::{AppHandle, Manager};
use crate::token_store::{self, StoredToken};
use crate::auth;
use crate::db::{self, StoredEmailRow};
use crate::gmail_client;

#[derive(Serialize, Clone, Debug)]
pub struct AccountPayload {
    pub id: String,
    pub email: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub is_primary: bool,      // true if it is the only/first account
    pub added_at: i64,
    pub health_status: String, // "ok" | "warning" | "error"
}

#[derive(Serialize, Clone, Debug)]
pub struct EmailPayload {
    pub id: String,
    pub account_id: String,
    pub thread_id: String,
    pub from_email: String,
    pub from_name: Option<String>,
    pub subject: String,
    pub snippet: String,
    pub body_html: Option<String>,
    pub body_text: Option<String>,
    pub is_read: bool,
    pub is_starred: bool,
    pub labels: Vec<String>,
    pub category: String,
    pub received_at: i64,
    pub snoozed_until: Option<i64>,
}

#[derive(Serialize, Clone, Debug)]
pub struct UnreadCountPayload {
    pub account_id: String,
    pub count: i64,
}

fn get_account_ids(app_handle: &AppHandle) -> Vec<String> {
    if let Ok(accounts) = db::get_all_accounts(app_handle) {
        return accounts.into_iter().map(|a| a.id).collect();
    }
    Vec::new()
}

fn map_token_to_payload(app_handle: &AppHandle, token: StoredToken) -> AccountPayload {
    let account_ids = get_account_ids(app_handle);
    let is_primary = account_ids.first() == Some(&token.account_id);
    
    AccountPayload {
        id: token.account_id,
        email: token.email,
        display_name: token.display_name,
        avatar_url: token.avatar_url,
        is_primary,
        added_at: chrono::Utc::now().timestamp(),
        health_status: "ok".to_string(),
    }
}

fn map_email_row_to_payload(row: StoredEmailRow) -> EmailPayload {
    let labels: Vec<String> = serde_json::from_str(&row.labels).unwrap_or_default();
    EmailPayload {
        id: row.id,
        account_id: row.account_id,
        thread_id: row.thread_id,
        from_email: row.from_email,
        from_name: row.from_name,
        subject: row.subject,
        snippet: row.snippet,
        body_html: row.body_html,
        body_text: row.body_text,
        is_read: row.is_read,
        is_starred: row.is_starred,
        labels,
        category: row.category,
        received_at: row.received_at,
        snoozed_until: row.snoozed_until,
    }
}

#[tauri::command]
pub fn add_account(app_handle: AppHandle) -> Result<AccountPayload, String> {
    let token = auth::run_oauth_flow(app_handle.clone())?;
    
    // Save to SQLite accounts table as well for polling and queries
    let account_ids = get_account_ids(&app_handle);
    let is_primary = account_ids.is_empty();
    
    let db_account = db::StoredAccountRow {
        id: token.account_id.clone(),
        email: token.email.clone(),
        display_name: token.display_name.clone(),
        avatar_url: token.avatar_url.clone(),
        color: "blue".to_string(), // Default color
        is_primary,
        added_at: chrono::Utc::now().timestamp(),
        poll_interval_seconds: 60,
        last_synced_at: None,
        health_status: "ok".to_string(),
        health_message: None,
    };
    
    db::upsert_account(&app_handle, &db_account)?;

    Ok(map_token_to_payload(&app_handle, token))
}

#[tauri::command]
pub fn remove_account(app_handle: AppHandle, account_id: String) -> Result<(), String> {
    token_store::delete_token(&app_handle, &account_id)?;
    // Delete from SQLite accounts table
    let db_path = app_handle.path().app_data_dir().map_err(|e| e.to_string())?.join("axiom_mail.db");
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM accounts WHERE id = ?", rusqlite::params![account_id]).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn list_accounts(app_handle: AppHandle) -> Result<Vec<AccountPayload>, String> {
    let tokens = token_store::load_all_tokens(&app_handle)?;
    let payloads = tokens
        .into_iter()
        .map(|t| map_token_to_payload(&app_handle, t))
        .collect();
    Ok(payloads)
}

#[tauri::command]
pub fn get_valid_token(app_handle: AppHandle, account_id: String) -> Result<String, String> {
    token_store::refresh_token_if_needed(&app_handle, &account_id)
}

#[tauri::command]
pub async fn fetch_emails(
    app_handle: AppHandle,
    account_id: Option<String>,
    category: Option<String>,
    limit: i64,
    offset: i64,
) -> Result<Vec<EmailPayload>, String> {
    // Execute on a blocking thread because rusqlite is synchronous
    tokio::task::spawn_blocking(move || {
        let acc_id_ref = account_id.as_deref();
        let cat_ref = category.as_deref();
        let rows = db::get_emails(&app_handle, acc_id_ref, cat_ref, limit, offset)?;
        let payloads = rows.into_iter().map(map_email_row_to_payload).collect();
        Ok(payloads)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn fetch_email_body(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
) -> Result<EmailPayload, String> {
    tokio::task::spawn_blocking(move || {
        // 1. Check if cached
        if let Some(row) = db::get_email_by_id(&app_handle, &email_id, &account_id)? {
            if row.body_html.is_some() || row.body_text.is_some() {
                return Ok(map_email_row_to_payload(row));
            }
        }
        
        // 2. Fetch from Gmail
        let token = token_store::refresh_token_if_needed(&app_handle, &account_id)?;
        
        // Run async block inside blocking thread using block_on
        let rt = tokio::runtime::Handle::current();
        let msg = rt.block_on(async {
            gmail_client::get_message(&token, &email_id, "full").await
        })?;
        
        let (html, text) = gmail_client::extract_body(&msg);
        
        db::update_email_body(&app_handle, &email_id, &account_id, html.as_deref(), text.as_deref())?;
        
        // 3. Return updated email
        if let Some(row) = db::get_email_by_id(&app_handle, &email_id, &account_id)? {
            Ok(map_email_row_to_payload(row))
        } else {
            Err("Failed to load email after caching".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mark_email_read(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        db::mark_email_read(&app_handle, &email_id, &account_id)?;
        
        let token = token_store::refresh_token_if_needed(&app_handle, &account_id)?;
        
        let rt = tokio::runtime::Handle::current();
        rt.block_on(async {
            gmail_client::modify_labels(&token, &email_id, &[], &["UNREAD".to_string()]).await
        })?;
        
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_unread_counts(app_handle: AppHandle) -> Result<Vec<UnreadCountPayload>, String> {
    tokio::task::spawn_blocking(move || {
        let accounts = db::get_all_accounts(&app_handle)?;
        let mut list = Vec::new();
        for acc in accounts {
            let count = db::get_unread_count(&app_handle, &acc.id)?;
            list.push(UnreadCountPayload {
                account_id: acc.id,
                count,
            });
        }
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn toggle_starred(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
    starred: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        // 1. Update SQLite
        let db_path = app_handle.path().app_data_dir().map_err(|e| e.to_string())?.join("axiom_mail.db");
        let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE emails SET is_starred = ? WHERE id = ? AND account_id = ?",
            rusqlite::params![if starred { 1 } else { 0 }, email_id, account_id],
        ).map_err(|e| e.to_string())?;
        
        // 2. Sync to Gmail
        let token = token_store::refresh_token_if_needed(&app_handle, &account_id)?;
        let add_labels = if starred { vec!["STARRED".to_string()] } else { vec![] };
        let remove_labels = if starred { vec![] } else { vec!["STARRED".to_string()] };
        
        let rt = tokio::runtime::Handle::current();
        rt.block_on(async {
            gmail_client::modify_labels(&token, &email_id, &add_labels, &remove_labels).await
        })?;
        
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct NotificationRulePayload {
    pub account_id: String,
    pub enabled: bool,
    pub vip_only: bool,
    pub vip_senders: Vec<String>,
    pub quiet_hours_enabled: bool,
    pub quiet_hours_start: String,
    pub quiet_hours_end: String,
    pub allowed_categories: Vec<String>,
}

fn map_row_to_rule_payload(row: db::NotificationRuleRow) -> NotificationRulePayload {
    let vip_senders = serde_json::from_str(&row.vip_senders).unwrap_or_default();
    let allowed_categories = serde_json::from_str(&row.allowed_categories).unwrap_or_default();
    NotificationRulePayload {
        account_id: row.account_id,
        enabled: row.enabled,
        vip_only: row.vip_only,
        vip_senders,
        quiet_hours_enabled: row.quiet_hours_enabled,
        quiet_hours_start: row.quiet_hours_start,
        quiet_hours_end: row.quiet_hours_end,
        allowed_categories,
    }
}

fn map_payload_to_rule_row(payload: NotificationRulePayload) -> db::NotificationRuleRow {
    let vip_senders = serde_json::to_string(&payload.vip_senders).unwrap_or_else(|_| "[]".to_string());
    let allowed_categories = serde_json::to_string(&payload.allowed_categories).unwrap_or_else(|_| "[\"primary\"]".to_string());
    db::NotificationRuleRow {
        account_id: payload.account_id,
        enabled: payload.enabled,
        vip_only: payload.vip_only,
        vip_senders,
        quiet_hours_enabled: payload.quiet_hours_enabled,
        quiet_hours_start: payload.quiet_hours_start,
        quiet_hours_end: payload.quiet_hours_end,
        allowed_categories,
    }
}

#[tauri::command]
pub async fn send_email(
    app_handle: AppHandle,
    account_id: String,
    to: Vec<String>,
    cc: Vec<String>,
    subject: String,
    body_html: String,
    in_reply_to: Option<String>,
    references: Option<String>,
) -> Result<String, String> {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};

    // 1. Get access token
    let token = token_store::refresh_token_if_needed(&app_handle, &account_id)?;
    
    // Get account email
    let db_path = app_handle.path().app_data_dir().map_err(|e| e.to_string())?.join("axiom_mail.db");
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    let account_email: String = conn.query_row(
        "SELECT email FROM accounts WHERE id = ?",
        rusqlite::params![account_id],
        |row| row.get(0),
    ).map_err(|e| e.to_string())?;

    // 2. Build RFC 2822 MIME message
    let to_header = to.join(", ");
    let cc_header = if cc.is_empty() {
        "".to_string()
    } else {
        format!("Cc: {}\r\n", cc.join(", "))
    };
    
    let in_reply_to_header = match &in_reply_to {
        Some(val) => format!("In-Reply-To: {}\r\n", val),
        None => "".to_string(),
    };
    
    let references_header = match &references {
        Some(val) => format!("References: {}\r\n", val),
        None => "".to_string(),
    };

    let body_base64 = base64::engine::general_purpose::STANDARD.encode(body_html.as_bytes());

    let raw_mime = format!(
        "From: {}\r\n\
         To: {}\r\n\
         {}{}{}Subject: {}\r\n\
         MIME-Version: 1.0\r\n\
         Content-Type: text/html; charset=UTF-8\r\n\
         Content-Transfer-Encoding: base64\r\n\r\n\
         {}",
        account_email,
        to_header,
        cc_header,
        in_reply_to_header,
        references_header,
        subject,
        body_base64
    );

    // 3. base64url-encode the entire raw MIME string (no padding)
    let raw_base64 = URL_SAFE_NO_PAD.encode(raw_mime.as_bytes());

    // 4. Send email via Gmail API client
    gmail_client::send_message(&token, &raw_base64).await
}

#[tauri::command]
pub fn snooze_email_cmd(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
    snooze_until: i64,
) -> Result<(), String> {
    db::snooze_email(&app_handle, &email_id, &account_id, snooze_until)
}

#[tauri::command]
pub fn unsnooze_email(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
) -> Result<(), String> {
    db::unsnooze_email(&app_handle, &email_id, &account_id)
}

#[tauri::command]
pub fn get_notification_rule_cmd(
    app_handle: AppHandle,
    account_id: String,
) -> Result<NotificationRulePayload, String> {
    let row = db::get_notification_rule(&app_handle, &account_id)?;
    Ok(map_row_to_rule_payload(row))
}

#[tauri::command]
pub fn save_notification_rule(
    app_handle: AppHandle,
    rule: NotificationRulePayload,
) -> Result<(), String> {
    let row = map_payload_to_rule_row(rule);
    db::upsert_notification_rule(&app_handle, &row)
}

#[tauri::command]
pub async fn set_poll_interval(
    app_handle: AppHandle,
    account_id: Option<String>,
    seconds: i64,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        db::update_poll_interval(&app_handle, account_id.as_deref(), seconds)
    })
    .await
    .map_err(|e| e.to_string())?
}
