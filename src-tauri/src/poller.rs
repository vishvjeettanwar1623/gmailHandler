// poller.rs
// Background async loop. Polls each account on its interval. Emits events on new mail.

use std::collections::HashMap;
use tauri::{AppHandle, Emitter};
use crate::db::{self, StoredAccountRow, StoredEmailRow};
use crate::gmail_client::{self, parse_email_address, classify_category};
use crate::token_store;
use crate::notification;

pub async fn start_poller(app_handle: AppHandle) {
    let mut last_polled: HashMap<String, i64> = HashMap::new();
    println!("Poller: background task started.");

    loop {
        // Sleep 15 seconds between loop ticks
        tokio::time::sleep(tokio::time::Duration::from_secs(15)).await;

        // Load accounts from DB
        let accounts = match db::get_all_accounts(&app_handle) {
            Ok(a) => a,
            Err(e) => {
                println!("Poller: failed to load accounts: {}", e);
                log::error!("Poller: failed to load accounts: {}", e);
                continue;
            }
        };

        let now = chrono::Utc::now().timestamp();

        for account in accounts {
            let last = last_polled.get(&account.id).copied().unwrap_or(0);
            let interval = account.poll_interval_seconds;

            if now - last < interval {
                continue; // Not time yet for this account
            }

            println!("Poller: triggering poll for account: {}", account.email);
            last_polled.insert(account.id.clone(), now);
            poll_account(app_handle.clone(), account).await;
        }

        // Check for snoozed emails that are now due
        if let Ok(due_emails) = db::get_due_snoozed_emails(&app_handle) {
            if !due_emails.is_empty() {
                let _ = db::clear_expired_snoozes(&app_handle);
                // Emit event to frontend so MailList refreshes
                let _ = app_handle.emit("snooze_expired", ());
            }
        }

        // Check for scheduled emails due to send
        match db::get_scheduled_emails_by_status(&app_handle, "pending") {
            Ok(scheduled) => {
                let now_time = chrono::Utc::now().timestamp();
                for email in scheduled {
                    if email.send_at <= now_time {
                        let app_handle_clone = app_handle.clone();
                        tokio::spawn(async move {
                            send_scheduled_email(app_handle_clone, email).await;
                        });
                    }
                }
            }
            Err(e) => log::error!("Poller: failed to check scheduled emails: {}", e),
        }
    }
}

async fn poll_account(app_handle: AppHandle, account: StoredAccountRow) {
    println!("Poller: polling account: {}", account.email);
    // 1. Refresh token
    let access_token = match token_store::refresh_token_if_needed(&app_handle, &account.id) {
        Ok(token) => {
            println!("Poller: token successfully refreshed for {}", account.email);
            token
        },
        Err(e) => {
            println!("Poller: failed to refresh token for {}: {}", account.email, e);
            log::error!("Poller: failed to refresh token for {}: {}", account.email, e);
            let mut acc = account.clone();
            acc.health_status = "error".to_string();
            acc.health_message = Some(e.clone());
            let _ = db::upsert_account(&app_handle, &acc);
            
            let _ = app_handle.emit("account_health_changed", serde_json::json!({
                "account_id": account.id,
                "status": "error",
                "message": e
            }));
            return;
        }
    };

    // 2. List message IDs in inbox
    println!("Poller: calling list_message_ids for {}", account.email);
    let list_resp = match gmail_client::list_message_ids(&access_token, Some("in:inbox"), 50, None).await {
        Ok(resp) => {
            println!("Poller: list_message_ids completed successfully for {}", account.email);
            resp
        },
        Err(e) => {
            println!("Poller: failed to list messages for {}: {}", account.email, e);
            log::error!("Poller: failed to list messages for {}: {}", account.email, e);
            // Do not update health status for transient network/API failures, just return
            return;
        }
    };

    // 3. Filter out existing cached message IDs
    let mut new_ids = Vec::new();
    if let Some(messages) = list_resp.messages {
        println!("Poller: found {} total messages in Gmail inbox for {}", messages.len(), account.email);
        for msg_ref in messages {
            match db::get_email_by_id(&app_handle, &msg_ref.id, &account.id) {
                Ok(None) => new_ids.push(msg_ref.id),
                Ok(Some(_)) => {} // Already cached
                Err(e) => {
                    log::error!("Poller: failed to query message details from db for {}: {}", msg_ref.id, e);
                }
            }
        }
    } else {
        println!("Poller: no messages found in Gmail inbox for {}", account.email);
    }

    println!("Poller: {} new messages to fetch for {}", new_ids.len(), account.email);

    // 4. Handle case with no new IDs
    if new_ids.is_empty() {
        let mut acc = account.clone();
        acc.last_synced_at = Some(chrono::Utc::now().timestamp());
        acc.health_status = "ok".to_string();
        acc.health_message = None;
        let _ = db::upsert_account(&app_handle, &acc);
        
        let _ = app_handle.emit("sync_complete", serde_json::json!({ "account_id": account.id }));
        return;
    }

    // 5. Fetch metadata for new message IDs
    println!("Poller: fetching metadata for {} new messages on {}", new_ids.len(), account.email);
    let fetched_messages = match gmail_client::get_messages_metadata(&access_token, &new_ids).await {
        Ok(msgs) => {
            println!("Poller: metadata fetch complete for {}", account.email);
            msgs
        },
        Err(e) => {
            println!("Poller: failed to fetch metadata for new messages on {}: {}", account.email, e);
            log::error!("Poller: failed to fetch metadata for new messages on {}: {}", account.email, e);
            return;
        }
    };

    // 6. Parse and store emails in SQLite
    let fetched_count = fetched_messages.len();
    let mut saved_emails = Vec::new();
    println!("Poller: starting to parse {} emails for {}", fetched_count, account.email);
    for msg in fetched_messages {
        let headers = msg.payload.as_ref()
            .and_then(|p| p.headers.as_ref())
            .cloned()
            .unwrap_or_default();
            
        let from_raw = find_header(&headers, "from").unwrap_or_default();
        let (from_name, from_email) = parse_email_address(&from_raw);
        
        let received_at = msg.internal_date.as_ref()
            .and_then(|d| d.parse::<i64>().ok())
            .map(|ms| ms / 1000)
            .unwrap_or_else(|| chrono::Utc::now().timestamp());
            
        let label_ids = msg.label_ids.clone().unwrap_or_default();
        let is_read = !label_ids.contains(&"UNREAD".to_string());
        let is_starred = label_ids.contains(&"STARRED".to_string());
        
        let ref_val = find_header(&headers, "references")
            .or_else(|| find_header(&headers, "in-reply-to"));

        let email_row = StoredEmailRow {
            id: msg.id.clone(),
            account_id: account.id.clone(),
            thread_id: msg.thread_id.clone(),
            from_email,
            from_name,
            subject: find_header(&headers, "subject").unwrap_or_else(|| "(no subject)".to_string()),
            snippet: msg.snippet.clone().unwrap_or_default(),
            body_html: None,
            body_text: None,
            is_read,
            is_starred,
            labels: serde_json::to_string(&label_ids).unwrap_or_else(|_| "[]".to_string()),
            category: classify_category(&label_ids).to_string(),
            received_at,
            snoozed_until: None,
            references: ref_val,
        };
        
        match db::upsert_emails(&app_handle, &[email_row.clone()]) {
            Ok(_) => {
                println!("Poller: successfully saved email ID {} (read: {}, category: {})", email_row.id, email_row.is_read, email_row.category);
                saved_emails.push(email_row);
            }
            Err(e) => {
                println!("Poller: failed to save email ID {}: {}", email_row.id, e);
            }
        }
    }
    println!("Poller: finished parsing and storing emails. Total saved: {}/{}", saved_emails.len(), fetched_count);

    // 7. Update account status
    let mut acc = account.clone();
    acc.last_synced_at = Some(chrono::Utc::now().timestamp());
    acc.health_status = "ok".to_string();
    acc.health_message = None;
    let _ = db::upsert_account(&app_handle, &acc);

    // 8. Fetch fresh unread count
    let unread_total = db::get_unread_count(&app_handle, &account.id).unwrap_or(0);
    
    // 9. Emit event for new emails
    let _ = app_handle.emit("new_emails", serde_json::json!({
        "account_id": account.id,
        "new_count": saved_emails.len(),
        "unread_total": unread_total
    }));

    // 10. Fire system notifications for qualified new emails
    let mut notify_candidates = Vec::new();
    if let Ok(rule) = db::get_notification_rule(&app_handle, &account.id) {
        for email in saved_emails {
            if !email.is_read && notification::should_notify(&rule, &email) {
                notify_candidates.push(email);
            }
        }
    }

    let ai_settings = db::get_ai_settings(&app_handle, &account.id).unwrap_or_default();
    let mut api_key_opt = None;
    if ai_settings.ai_filter_enabled {
        if let Ok(Some(key)) = load_openrouter_key(&app_handle) {
            api_key_opt = Some(key);
        }
    }

    let mut final_notifies = Vec::new();
    if let Some(api_key) = api_key_opt {
        let mut futures = Vec::new();
        for email in &notify_candidates {
            let api_key_clone = api_key.clone();
            let model_clone = ai_settings.model.clone();
            let from_email = email.from_email.clone();
            let from_name = email.from_name.clone();
            let subject = email.subject.clone();
            let snippet = email.snippet.clone();
            futures.push(tokio::spawn(async move {
                let is_important = crate::openrouter_client::classify_importance(
                    &api_key_clone,
                    &model_clone,
                    &from_email,
                    from_name.as_deref(),
                    &subject,
                    &snippet,
                ).await.unwrap_or(true); // Fail open
                is_important
            }));
        }
        
        let results = futures::future::join_all(futures).await;
        for (idx, res) in results.into_iter().enumerate() {
            let is_important = res.unwrap_or(true); // Fail open on task panic
            if is_important {
                final_notifies.push(notify_candidates[idx].clone());
            }
        }
    } else {
        final_notifies = notify_candidates;
    }

    for email in final_notifies {
        notification::fire_notification(
            &app_handle,
            &account.email,
            &email.subject,
            email.from_name.as_deref(),
            &email.from_email
        );
    }

    // 11. Update tray badge
    if let Ok(all_accounts) = db::get_all_accounts(&app_handle) {
        let mut total_secondary_unread = 0;
        for acc in all_accounts {
            if !acc.is_primary {
                if let Ok(count) = db::get_unread_count(&app_handle, &acc.id) {
                    total_secondary_unread += count;
                }
            }
        }
        crate::tray::update_tray_badge(&app_handle, total_secondary_unread);
    }
}

fn find_header(headers: &[gmail_client::GmailHeader], name: &str) -> Option<String> {
    headers.iter()
        .find(|h| h.name.eq_ignore_ascii_case(name))
        .map(|h| h.value.clone())
}

fn load_openrouter_key(app_handle: &AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_store::StoreExt;
    let store = app_handle.store("app_settings.dat").map_err(|e| e.to_string())?;
    match store.get("openrouter_api_key") {
        Some(val) => {
            let key_str = val.as_str().ok_or("Invalid store value format")?;
            Ok(Some(key_str.to_string()))
        }
        None => Ok(None),
    }
}

async fn send_scheduled_email(app_handle: AppHandle, email: db::ScheduledEmailRow) {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};

    if let Err(e) = db::update_scheduled_email_status(&app_handle, &email.id, "sending", None) {
        log::error!("Poller: failed to update scheduled email {} status to sending: {}", email.id, e);
        return;
    }

    let token = match token_store::refresh_token_if_needed(&app_handle, &email.account_id) {
        Ok(t) => t,
        Err(e) => {
            log::error!("Poller: failed to refresh token for scheduled email {}: {}", email.id, e);
            let _ = db::update_scheduled_email_status(&app_handle, &email.id, "failed", Some(&e));
            let _ = app_handle.emit("scheduled_send_failed", serde_json::json!({
                "id": email.id,
                "subject": email.subject,
                "error": e
            }));
            return;
        }
    };

    let account_email = match db::get_all_accounts(&app_handle) {
        Ok(accounts) => {
            match accounts.iter().find(|a| a.id == email.account_id) {
                Some(acc) => acc.email.clone(),
                None => {
                    let err_msg = "Account not found".to_string();
                    let _ = db::update_scheduled_email_status(&app_handle, &email.id, "failed", Some(&err_msg));
                    let _ = app_handle.emit("scheduled_send_failed", serde_json::json!({
                        "id": email.id,
                        "subject": email.subject,
                        "error": err_msg
                    }));
                    return;
                }
            }
        }
        Err(e) => {
            let _ = db::update_scheduled_email_status(&app_handle, &email.id, "failed", Some(&e));
            let _ = app_handle.emit("scheduled_send_failed", serde_json::json!({
                "id": email.id,
                "subject": email.subject,
                "error": e
            }));
            return;
        }
    };

    let to: Vec<String> = serde_json::from_str(&email.to_addresses).unwrap_or_default();
    let cc: Vec<String> = serde_json::from_str(&email.cc_addresses).unwrap_or_default();

    let to_header = to.join(", ");
    let cc_header = if cc.is_empty() {
        "".to_string()
    } else {
        format!("Cc: {}\r\n", cc.join(", "))
    };
    
    let in_reply_to_header = match &email.in_reply_to {
        Some(val) => format!("In-Reply-To: {}\r\n", val),
        None => "".to_string(),
    };
    
    let references_header = match &email.references {
        Some(val) => format!("References: {}\r\n", val),
        None => "".to_string(),
    };

    let body_base64 = base64::engine::general_purpose::STANDARD.encode(email.body_html.as_bytes());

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
        email.subject,
        body_base64
    );

    let raw_base64 = URL_SAFE_NO_PAD.encode(raw_mime.as_bytes());

    match gmail_client::send_message(&token, &raw_base64).await {
        Ok(_) => {
            if let Err(e) = db::update_scheduled_email_status(&app_handle, &email.id, "sent", None) {
                log::error!("Poller: failed to update scheduled email {} status to sent: {}", email.id, e);
            }
        }
        Err(e) => {
            log::error!("Poller: failed to send scheduled email {}: {}", email.id, e);
            let _ = db::update_scheduled_email_status(&app_handle, &email.id, "failed", Some(&e));
            let _ = app_handle.emit("scheduled_send_failed", serde_json::json!({
                "id": email.id,
                "subject": email.subject,
                "error": e
            }));
        }
    }
}
