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

    loop {
        // Sleep 15 seconds between loop ticks
        tokio::time::sleep(tokio::time::Duration::from_secs(15)).await;

        // Load accounts from DB
        let accounts = match db::get_all_accounts(&app_handle) {
            Ok(a) => a,
            Err(e) => {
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
    }
}

async fn poll_account(app_handle: AppHandle, account: StoredAccountRow) {
    // 1. Refresh token
    let access_token = match token_store::refresh_token_if_needed(&app_handle, &account.id) {
        Ok(token) => token,
        Err(e) => {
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
    let list_resp = match gmail_client::list_message_ids(&access_token, Some("in:inbox"), 50, None).await {
        Ok(resp) => resp,
        Err(e) => {
            log::error!("Poller: failed to list messages for {}: {}", account.email, e);
            // Do not update health status for transient network/API failures, just return
            return;
        }
    };

    // 3. Filter out existing cached message IDs
    let mut new_ids = Vec::new();
    if let Some(messages) = list_resp.messages {
        for msg_ref in messages {
            match db::get_email_by_id(&app_handle, &msg_ref.id, &account.id) {
                Ok(None) => new_ids.push(msg_ref.id),
                Ok(Some(_)) => {} // Already cached
                Err(e) => {
                    log::error!("Poller: failed to query message details from db for {}: {}", msg_ref.id, e);
                }
            }
        }
    }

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
    let fetched_messages = match gmail_client::get_messages_metadata(&access_token, &new_ids).await {
        Ok(msgs) => msgs,
        Err(e) => {
            log::error!("Poller: failed to fetch metadata for new messages on {}: {}", account.email, e);
            return;
        }
    };

    // 6. Parse and store emails in SQLite
    let mut saved_emails = Vec::new();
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
        };
        
        if let Ok(_) = db::upsert_emails(&app_handle, &[email_row.clone()]) {
            saved_emails.push(email_row);
        }
    }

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
    if let Ok(rule) = db::get_notification_rule(&app_handle, &account.id) {
        for email in saved_emails {
            // Only notify for fresh incoming mail that is unread
            if !email.is_read && notification::should_notify(&rule, &email) {
                notification::fire_notification(
                    &app_handle,
                    &account.email,
                    &email.subject,
                    email.from_name.as_deref(),
                    &email.from_email
                );
            }
        }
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
