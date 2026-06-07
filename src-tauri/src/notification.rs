// notification.rs
// Read/write notification rules. Helpers for rule evaluation logic.

use tauri::AppHandle;
use crate::db::{NotificationRuleRow, StoredEmailRow};

pub fn should_notify(rule: &NotificationRuleRow, email: &StoredEmailRow) -> bool {
    // 1. If rule is disabled, no notification
    if !rule.enabled {
        return false;
    }

    // 2. If quiet hours are enabled, check if current time is within range
    if rule.quiet_hours_enabled {
        let local_now = chrono::Local::now();
        let current_time = local_now.format("%H:%M").to_string();
        if is_time_in_range(&current_time, &rule.quiet_hours_start, &rule.quiet_hours_end) {
            return false;
        }
    }

    // 3. Parse and check allowed categories
    let allowed_categories: Vec<String> = serde_json::from_str(&rule.allowed_categories).unwrap_or_default();
    if !allowed_categories.contains(&email.category) {
        return false;
    }

    // 4. Parse and check VIP list if vip_only is enabled
    if rule.vip_only {
        let vip_senders: Vec<String> = serde_json::from_str(&rule.vip_senders).unwrap_or_default();
        if !vip_senders.contains(&email.from_email) {
            return false;
        }
    }

    true
}

fn is_time_in_range(current: &str, start: &str, end: &str) -> bool {
    if start <= end {
        current >= start && current <= end
    } else {
        // Overnight window (e.g. 22:00 to 08:00)
        current >= start || current <= end
    }
}

pub fn fire_notification(
    app_handle: &AppHandle,
    account_email: &str,
    subject: &str,
    from_name: Option<&str>,
    from_email: &str,
) {
    use std::hash::{Hash, Hasher};
    use tauri_plugin_notification::NotificationExt;

    // Hash the account email to map to a 32-bit integer identifier
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    account_email.hash(&mut hasher);
    let notification_id = (hasher.finish() & 0x7FFFFFFF) as i32;

    let title = from_name.unwrap_or(from_email);

    let _ = app_handle.notification()
        .builder()
        .id(notification_id)
        .title(title)
        .body(subject)
        .show();
}
