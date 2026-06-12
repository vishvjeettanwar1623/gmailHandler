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
    pub color: String,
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
    pub references: Option<String>,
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
    
    let mut color = "blue".to_string();
    let mut added_at = chrono::Utc::now().timestamp();
    
    if let Ok(db_path) = app_handle.path().app_data_dir().map(|p| p.join("axiom_mail.db")) {
        if let Ok(conn) = rusqlite::Connection::open(db_path) {
            if let Ok(row) = conn.query_row(
                "SELECT color, added_at FROM accounts WHERE id = ?",
                rusqlite::params![token.account_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            ) {
                color = row.0;
                added_at = row.1;
            }
        }
    }
    
    AccountPayload {
        id: token.account_id,
        email: token.email,
        display_name: token.display_name,
        avatar_url: token.avatar_url,
        color,
        is_primary,
        added_at,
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
        references: row.references,
    }
}

#[tauri::command]
pub async fn add_account(app_handle: AppHandle) -> Result<AccountPayload, String> {
    tokio::task::spawn_blocking(move || {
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
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_oauth_flow() {
    auth::OAUTH_CANCELLED.store(true, std::sync::atomic::Ordering::Relaxed);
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
pub async fn get_valid_token(app_handle: AppHandle, account_id: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        token_store::refresh_token_if_needed(&app_handle, &account_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn fetch_emails(
    app_handle: AppHandle,
    account_id: Option<String>,
    category: Option<String>,
    limit: i64,
    offset: i64,
) -> Result<Vec<EmailPayload>, String> {
    println!("FFI: fetch_emails called with account_id={:?}, category={:?}, limit={}, offset={}", account_id, category, limit, offset);
    // Execute on a blocking thread because rusqlite is synchronous
    tokio::task::spawn_blocking(move || {
        // Diagnostic query
        if let Ok(db_path) = app_handle.path().app_data_dir().map(|p| p.join("axiom_mail.db")) {
            if let Ok(conn) = rusqlite::Connection::open(&db_path) {
                if let Ok(mut stmt) = conn.prepare("SELECT category, COUNT(*) FROM emails GROUP BY category") {
                    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)));
                    if let Ok(rows) = rows {
                        for row in rows {
                            if let Ok((cat, count)) = row {
                                println!("DIAGNOSTIC: Category '{}' has {} rows in DB", cat, count);
                            }
                        }
                    }
                }
                
                // Let's also count total rows
                if let Ok(count) = conn.query_row("SELECT COUNT(*) FROM emails", [], |r| r.get::<_, i64>(0)) {
                    println!("DIAGNOSTIC: Total emails in DB: {}", count);
                }
            }
        }

        let acc_id_ref = account_id.as_deref();
        let cat_ref = category.as_deref();
        let rows = db::get_emails(&app_handle, acc_id_ref, cat_ref, limit, offset)?;
        println!("FFI: get_emails returned {} rows from DB", rows.len());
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

#[tauri::command]
pub async fn update_account_color(
    app_handle: AppHandle,
    account_id: String,
    color: String,
) -> Result<(), String> {
    let allowed_colors = vec![
        "blue", "green", "purple", "orange", "pink",
        "teal", "red", "yellow", "indigo", "cyan"
    ];
    if !allowed_colors.contains(&color.as_str()) {
        return Err("Invalid color".to_string());
    }
    
    db::update_account_color(&app_handle, &account_id, &color)?;
    Ok(())
}

#[tauri::command]
pub async fn search_emails(
    app_handle: AppHandle,
    query: String,
    account_id: Option<String>,
    max_results: u32,
) -> Result<Vec<EmailPayload>, String> {
    // 1. Get accounts to search
    let accounts_to_search = if let Some(acc_id) = account_id {
        if let Some(acc) = db::get_all_accounts(&app_handle)?.into_iter().find(|a| a.id == acc_id) {
            vec![acc]
        } else {
            return Err("Account not found".to_string());
        }
    } else {
        db::get_all_accounts(&app_handle)?
    };

    // 2. Perform searches concurrently
    let mut futures = Vec::new();
    for acc in accounts_to_search {
        let app_handle_clone = app_handle.clone();
        let query_clone = query.clone();
        let limit = max_results.min(20);
        futures.push(tokio::spawn(async move {
            let token = match token_store::refresh_token_if_needed(&app_handle_clone, &acc.id) {
                Ok(t) => t,
                Err(e) => {
                    log::error!("Search: failed to refresh token for {}: {}", acc.email, e);
                    return Vec::new();
                }
            };
            
            let search_q = query_clone;
            match gmail_client::list_message_ids(&token, Some(&search_q), limit, None).await {
                Ok(resp) => {
                    if let Some(messages) = resp.messages {
                        messages.into_iter().map(|m| (m.id, acc.id.clone(), token.clone())).collect::<Vec<_>>()
                    } else {
                        Vec::new()
                    }
                }
                Err(e) => {
                    log::error!("Search: failed to list messages for {}: {}", acc.email, e);
                    Vec::new()
                }
            }
        }));
    }

    let results = futures::future::join_all(futures).await;
    
    // Flatten search results
    let mut all_found: Vec<(String, String, String)> = Vec::new();
    for res in results {
        if let Ok(list) = res {
            all_found.extend(list);
        }
    }

    if all_found.is_empty() {
        return Ok(Vec::new());
    }

    // 3. Group by account to fetch metadata concurrently per account
    let mut by_account: std::collections::HashMap<String, (String, Vec<String>)> = std::collections::HashMap::new();
    for (email_id, account_id, token) in all_found {
        by_account.entry(account_id.clone())
            .or_insert_with(|| (token, Vec::new()))
            .1.push(email_id);
    }

    let mut detail_futures = Vec::new();
    for (account_id, (token, ids)) in by_account {
        let app_handle_clone = app_handle.clone();
        detail_futures.push(tokio::spawn(async move {
            match gmail_client::get_messages_metadata(&token, &ids).await {
                Ok(msgs) => {
                    let mut rows = Vec::new();
                    for msg in msgs {
                        let headers = msg.payload.as_ref()
                            .and_then(|p| p.headers.as_ref())
                            .cloned()
                            .unwrap_or_default();
                            
                        let from_raw = headers.iter().find(|h| h.name.eq_ignore_ascii_case("from")).map(|h| h.value.clone()).unwrap_or_default();
                        let (from_name, from_email) = gmail_client::parse_email_address(&from_raw);
                        
                        let received_at = msg.internal_date.as_ref()
                            .and_then(|d| d.parse::<i64>().ok())
                            .map(|ms| ms / 1000)
                            .unwrap_or_else(|| chrono::Utc::now().timestamp());
                            
                        let label_ids = msg.label_ids.clone().unwrap_or_default();
                        let is_read = !label_ids.contains(&"UNREAD".to_string());
                        let is_starred = label_ids.contains(&"STARRED".to_string());
                        
                        let ref_val = headers.iter()
                            .find(|h| h.name.eq_ignore_ascii_case("references"))
                            .or_else(|| headers.iter().find(|h| h.name.eq_ignore_ascii_case("in-reply-to")))
                            .map(|h| h.value.clone());
                            
                        let email_row = db::StoredEmailRow {
                            id: msg.id.clone(),
                            account_id: account_id.clone(),
                            thread_id: msg.thread_id.clone(),
                            from_email,
                            from_name,
                            subject: headers.iter().find(|h| h.name.eq_ignore_ascii_case("subject")).map(|h| h.value.clone()).unwrap_or_else(|| "(no subject)".to_string()),
                            snippet: msg.snippet.clone().unwrap_or_default(),
                            body_html: None,
                            body_text: None,
                            is_read,
                            is_starred,
                            labels: serde_json::to_string(&label_ids).unwrap_or_else(|_| "[]".to_string()),
                            category: gmail_client::classify_category(&label_ids).to_string(),
                            received_at,
                            snoozed_until: None,
                            references: ref_val,
                        };
                        
                        if let Ok(_) = db::upsert_emails(&app_handle_clone, &[email_row.clone()]) {
                            rows.push(email_row);
                        }
                    }
                    rows
                }
                Err(e) => {
                    log::error!("Search details failed for account {}: {}", account_id, e);
                    Vec::new()
                }
            }
        }));
    }

    let detail_results = futures::future::join_all(detail_futures).await;
    let mut final_rows = Vec::new();
    for res in detail_results {
        if let Ok(rows) = res {
            final_rows.extend(rows);
        }
    }

    // Sort by received_at DESC
    final_rows.sort_by(|a, b| b.received_at.cmp(&a.received_at));

    // Map to EmailPayload
    let payloads = final_rows.into_iter().map(|row| {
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
            references: row.references,
        }
    }).collect();

    Ok(payloads)
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct TemplatePayload {
    pub id: String,
    pub name: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[tauri::command]
pub fn get_templates(app_handle: AppHandle) -> Result<Vec<TemplatePayload>, String> {
    let rows = db::get_all_templates(&app_handle)?;
    let payloads = rows.into_iter().map(|r| TemplatePayload {
        id: r.id,
        name: r.name,
        body: r.body,
        created_at: r.created_at,
        updated_at: r.updated_at,
    }).collect();
    Ok(payloads)
}

#[tauri::command]
pub fn create_template(
    app_handle: AppHandle,
    name: String,
    body: String,
) -> Result<TemplatePayload, String> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();
    db::insert_template(&app_handle, &id, &name, &body, now, now)?;
    Ok(TemplatePayload {
        id,
        name,
        body,
        created_at: now,
        updated_at: now,
    })
}

#[tauri::command]
pub fn update_template(
    app_handle: AppHandle,
    id: String,
    name: String,
    body: String,
) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp();
    db::update_template(&app_handle, &id, &name, &body, now)
}

#[tauri::command]
pub fn delete_template(app_handle: AppHandle, id: String) -> Result<(), String> {
    db::delete_template(&app_handle, &id)
}

#[tauri::command]
pub async fn trash_email(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
) -> Result<(), String> {
    let token = token_store::refresh_token_if_needed(&app_handle, &account_id)?;
    
    let rt = tokio::runtime::Handle::current();
    rt.block_on(async {
        gmail_client::modify_labels(&token, &email_id, &["TRASH".to_string()], &["INBOX".to_string()]).await
    })?;
    
    db::remove_email_from_inbox(&app_handle, &email_id, &account_id)?;
    Ok(())
}

#[tauri::command]
pub async fn toggle_read(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
    is_read: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let db_path = app_handle.path().app_data_dir().map_err(|e| e.to_string())?.join("axiom_mail.db");
        let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE emails SET is_read = ? WHERE id = ? AND account_id = ?",
            rusqlite::params![if is_read { 1 } else { 0 }, email_id, account_id],
        ).map_err(|e| e.to_string())?;
        
        let token = token_store::refresh_token_if_needed(&app_handle, &account_id)?;
        let add_labels = if is_read { vec![] } else { vec!["UNREAD".to_string()] };
        let remove_labels = if is_read { vec!["UNREAD".to_string()] } else { vec![] };
        
        let rt = tokio::runtime::Handle::current();
        rt.block_on(async {
            gmail_client::modify_labels(&token, &email_id, &add_labels, &remove_labels).await
        })?;
        
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Session 6 Commands
use tauri_plugin_store::StoreExt;
use crate::openrouter_client;

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct AiSettingsPayload {
    pub account_id: String,
    pub ai_filter_enabled: bool,
    pub ai_draft_enabled: bool,
    pub model: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct ScheduledEmailPayload {
    pub id: String,
    pub account_id: String,
    pub to_addresses: Vec<String>,
    pub cc_addresses: Vec<String>,
    pub subject: String,
    pub body_html: String,
    pub send_at: i64,
    pub created_at: i64,
    pub status: String,
}

#[tauri::command]
pub fn save_openrouter_key(app_handle: AppHandle, api_key: String) -> Result<(), String> {
    let store = app_handle.store("app_settings.dat").map_err(|e| e.to_string())?;
    store.set("openrouter_api_key".to_string(), serde_json::Value::String(api_key));
    store.save().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_openrouter_key(app_handle: AppHandle) -> Result<Option<String>, String> {
    let store = app_handle.store("app_settings.dat").map_err(|e| e.to_string())?;
    match store.get("openrouter_api_key") {
        Some(val) => {
            let key_str = val.as_str().ok_or("Invalid store value format")?;
            Ok(Some(key_str.to_string()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub fn delete_openrouter_key(app_handle: AppHandle) -> Result<(), String> {
    let store = app_handle.store("app_settings.dat").map_err(|e| e.to_string())?;
    store.delete("openrouter_api_key");
    store.save().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_ai_settings_cmd(app_handle: AppHandle, account_id: String) -> Result<AiSettingsPayload, String> {
    let row = db::get_ai_settings(&app_handle, &account_id)?;
    Ok(AiSettingsPayload {
        account_id: row.account_id,
        ai_filter_enabled: row.ai_filter_enabled,
        ai_draft_enabled: row.ai_draft_enabled,
        model: row.model,
    })
}

#[tauri::command]
pub fn save_ai_settings_cmd(app_handle: AppHandle, settings: AiSettingsPayload) -> Result<(), String> {
    let row = db::AiSettingsRow {
        account_id: settings.account_id,
        ai_filter_enabled: settings.ai_filter_enabled,
        ai_draft_enabled: settings.ai_draft_enabled,
        model: settings.model,
    };
    db::upsert_ai_settings(&app_handle, &row)
}

fn strip_html_tags(html: &str) -> String {
    let mut result = String::new();
    let mut in_tag = false;
    for c in html.chars() {
        if c == '<' {
            in_tag = true;
        } else if c == '>' {
            in_tag = false;
        } else if !in_tag {
            result.push(c);
        }
    }
    result
}

#[tauri::command]
pub async fn generate_draft_reply_cmd(
    app_handle: AppHandle,
    email_id: String,
    account_id: String,
) -> Result<String, String> {
    // 1. Fetch email body
    let email = tokio::task::spawn_blocking({
        let app_handle_clone = app_handle.clone();
        let email_id_clone = email_id.clone();
        let account_id_clone = account_id.clone();
        move || db::get_email_by_id(&app_handle_clone, &email_id_clone, &account_id_clone)
    })
    .await
    .map_err(|e| e.to_string())??;

    let email = match email {
        Some(e) => {
            if e.body_html.is_some() || e.body_text.is_some() {
                e
            } else {
                let payload = fetch_email_body(app_handle.clone(), email_id.clone(), account_id.clone()).await?;
                db::StoredEmailRow {
                    id: payload.id,
                    account_id: payload.account_id,
                    thread_id: payload.thread_id,
                    from_email: payload.from_email,
                    from_name: payload.from_name,
                    subject: payload.subject,
                    snippet: payload.snippet,
                    body_html: payload.body_html,
                    body_text: payload.body_text,
                    is_read: payload.is_read,
                    is_starred: payload.is_starred,
                    labels: serde_json::to_string(&payload.labels).unwrap_or_default(),
                    category: payload.category,
                    received_at: payload.received_at,
                    snoozed_until: payload.snoozed_until,
                    references: payload.references,
                }
            }
        }
        None => {
            let payload = fetch_email_body(app_handle.clone(), email_id.clone(), account_id.clone()).await?;
            db::StoredEmailRow {
                id: payload.id,
                account_id: payload.account_id,
                thread_id: payload.thread_id,
                from_email: payload.from_email,
                from_name: payload.from_name,
                subject: payload.subject,
                snippet: payload.snippet,
                body_html: payload.body_html,
                body_text: payload.body_text,
                is_read: payload.is_read,
                is_starred: payload.is_starred,
                labels: serde_json::to_string(&payload.labels).unwrap_or_default(),
                category: payload.category,
                received_at: payload.received_at,
                snoozed_until: payload.snoozed_until,
                references: payload.references,
            }
        }
    };

    // 2. Load settings
    let ai_settings = db::get_ai_settings(&app_handle, &account_id)?;
    if !ai_settings.ai_draft_enabled {
        return Err("AI drafts are not enabled for this account".to_string());
    }

    // 3. Load API key
    let api_key = match get_openrouter_key(app_handle.clone())? {
        Some(key) => key,
        None => return Err("OpenRouter API key not configured. Add your key in Settings → AI.".to_string()),
    };

    // Get account email
    let accounts_list = db::get_all_accounts(&app_handle)?;
    let account = accounts_list.iter().find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;
    let account_email = &account.email;

    // 4. Build context
    let raw_body = if let Some(text) = &email.body_text {
        text.clone()
    } else if let Some(html) = &email.body_html {
        strip_html_tags(html)
    } else {
        email.snippet.clone()
    };

    let date_str = chrono::NaiveDateTime::from_timestamp_opt(email.received_at, 0)
        .map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string())
        .unwrap_or_else(|| email.received_at.to_string());

    let from_display = match &email.from_name {
        Some(name) => format!("{} <{}>", name, email.from_email),
        None => email.from_email.clone(),
    };

    let is_reply_note = if email.references.is_some() {
        "\n[This is a reply in an ongoing thread]\n"
    } else {
        ""
    };

    let thread_context = format!(
        "--- Email from {} on {} ---\nSubject: {}\n{}{}\n",
        from_display, date_str, email.subject, is_reply_note, raw_body
    );

    // 5. Generate reply
    openrouter_client::generate_draft_reply(&api_key, &ai_settings.model, &thread_context, account_email).await
}

#[tauri::command]
pub async fn schedule_email(
    app_handle: AppHandle,
    account_id: String,
    to: Vec<String>,
    cc: Vec<String>,
    subject: String,
    body_html: String,
    in_reply_to: Option<String>,
    references: Option<String>,
    send_at: i64,
) -> Result<String, String> {
    let now = chrono::Utc::now().timestamp();
    if send_at < now + 60 {
        return Err("Send time must be at least 1 minute in the future".to_string());
    }

    let id = uuid::Uuid::new_v4().to_string();
    let to_json = serde_json::to_string(&to).map_err(|e| e.to_string())?;
    let cc_json = serde_json::to_string(&cc).map_err(|e| e.to_string())?;

    let row = db::ScheduledEmailRow {
        id: id.clone(),
        account_id,
        to_addresses: to_json,
        cc_addresses: cc_json,
        subject,
        body_html,
        in_reply_to,
        references,
        send_at,
        created_at: now,
        status: "pending".to_string(),
        error_message: None,
    };

    tokio::task::spawn_blocking(move || {
        db::insert_scheduled_email(&app_handle, &row)
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(id)
}

#[tauri::command]
pub async fn get_scheduled_emails(app_handle: AppHandle) -> Result<Vec<ScheduledEmailPayload>, String> {
    tokio::task::spawn_blocking(move || {
        let rows = db::get_scheduled_emails_by_status(&app_handle, "pending")?;
        let payloads = rows.into_iter().map(|r| {
            let to: Vec<String> = serde_json::from_str(&r.to_addresses).unwrap_or_default();
            let cc: Vec<String> = serde_json::from_str(&r.cc_addresses).unwrap_or_default();
            ScheduledEmailPayload {
                id: r.id,
                account_id: r.account_id,
                to_addresses: to,
                cc_addresses: cc,
                subject: r.subject,
                body_html: r.body_html,
                send_at: r.send_at,
                created_at: r.created_at,
                status: r.status,
            }
        }).collect();
        Ok(payloads)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cancel_scheduled_email(app_handle: AppHandle, id: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        db::delete_scheduled_email(&app_handle, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}
