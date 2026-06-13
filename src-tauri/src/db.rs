// db.rs
// All SQLite operations via tauri-plugin-sql or rusqlite. Schema creation, migrations, CRUD.

use tauri::{AppHandle, Manager};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoredAccountRow {
    pub id: String,
    pub email: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub color: String,
    pub is_primary: bool,
    pub added_at: i64,
    pub poll_interval_seconds: i64,
    pub last_synced_at: Option<i64>,
    pub health_status: String,
    pub health_message: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoredEmailRow {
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
    pub labels: String, // JSON string
    pub category: String,
    pub received_at: i64,
    pub snoozed_until: Option<i64>,
    pub references: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NotificationRuleRow {
    pub account_id: String,
    pub enabled: bool,
    pub vip_only: bool,
    pub vip_senders: String, // JSON string
    pub quiet_hours_enabled: bool,
    pub quiet_hours_start: String,
    pub quiet_hours_end: String,
    pub allowed_categories: String, // JSON string
}

fn get_db_path(app_handle: &AppHandle) -> Result<std::path::PathBuf, String> {
    let mut path = app_handle.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    path.push("axiom_mail.db");
    println!("DEBUG DB PATH: {:?}", path);
    Ok(path)
}

pub fn init(app_handle: &AppHandle) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute("PRAGMA foreign_keys = ON;", []).map_err(|e| e.to_string())?;

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS accounts (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          display_name TEXT NOT NULL,
          avatar_url TEXT,
          color TEXT NOT NULL DEFAULT 'blue',
          is_primary INTEGER NOT NULL DEFAULT 0,
          added_at INTEGER NOT NULL,
          poll_interval_seconds INTEGER NOT NULL DEFAULT 60,
          last_synced_at INTEGER,
          health_status TEXT NOT NULL DEFAULT 'ok',
          health_message TEXT
        );

        CREATE TABLE IF NOT EXISTS emails (
          id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          from_email TEXT NOT NULL,
          from_name TEXT,
          subject TEXT NOT NULL DEFAULT '(no subject)',
          snippet TEXT NOT NULL DEFAULT '',
          body_html TEXT,
          body_text TEXT,
          is_read INTEGER NOT NULL DEFAULT 0,
          is_starred INTEGER NOT NULL DEFAULT 0,
          labels TEXT NOT NULL DEFAULT '[]',
          category TEXT NOT NULL DEFAULT 'primary',
          received_at INTEGER NOT NULL,
          snoozed_until INTEGER,
          \"references\" TEXT,
          PRIMARY KEY (id, account_id),
          FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS notification_rules (
          account_id TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL DEFAULT 1,
          vip_only INTEGER NOT NULL DEFAULT 0,
          vip_senders TEXT NOT NULL DEFAULT '[]',
          quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
          quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
          quiet_hours_end TEXT NOT NULL DEFAULT '08:00',
          allowed_categories TEXT NOT NULL DEFAULT '[\"primary\"]',
          FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS snoozed_emails (
          email_id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          snoozed_until INTEGER NOT NULL,
          snoozed_at INTEGER NOT NULL,
          PRIMARY KEY (email_id, account_id)
        );

        CREATE INDEX IF NOT EXISTS idx_emails_account_received
          ON emails(account_id, received_at DESC);

        CREATE INDEX IF NOT EXISTS idx_emails_category
          ON emails(account_id, category, received_at DESC);

        CREATE TABLE IF NOT EXISTS reply_templates (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_settings (
          account_id TEXT PRIMARY KEY,
          ai_filter_enabled INTEGER NOT NULL DEFAULT 0,
          ai_draft_enabled INTEGER NOT NULL DEFAULT 0,
          model TEXT NOT NULL DEFAULT 'openai/gpt-4o-mini',
          FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS scheduled_emails (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          to_addresses TEXT NOT NULL,
          cc_addresses TEXT NOT NULL,
          subject TEXT NOT NULL,
          body_html TEXT NOT NULL,
          in_reply_to TEXT,
          \"references\" TEXT,
          send_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          error_message TEXT,
          FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_scheduled_emails_send_at
          ON scheduled_emails(status, send_at ASC);"
    ).map_err(|e| e.to_string())?;

    // Migration: Dynamically add "references" column to emails table if it doesn't exist yet
    let _ = conn.execute("ALTER TABLE emails ADD COLUMN \"references\" TEXT", []);

    insert_default_notification_rules(app_handle)?;

    Ok(())
}

pub fn upsert_account(app_handle: &AppHandle, account: &StoredAccountRow) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT INTO accounts (id, email, display_name, avatar_url, color, is_primary, added_at, poll_interval_seconds, last_synced_at, health_status, health_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
            email = excluded.email,
            display_name = excluded.display_name,
            avatar_url = excluded.avatar_url,
            color = excluded.color,
            is_primary = excluded.is_primary,
            added_at = excluded.added_at,
            poll_interval_seconds = excluded.poll_interval_seconds,
            last_synced_at = excluded.last_synced_at,
            health_status = excluded.health_status,
            health_message = excluded.health_message",
        rusqlite::params![
            account.id,
            account.email,
            account.display_name,
            account.avatar_url,
            account.color,
            if account.is_primary { 1 } else { 0 },
            account.added_at,
            account.poll_interval_seconds,
            account.last_synced_at,
            account.health_status,
            account.health_message,
        ],
    ).map_err(|e| e.to_string())?;

    insert_default_notification_rules(app_handle)?;

    Ok(())
}

pub fn get_all_accounts(app_handle: &AppHandle) -> Result<Vec<StoredAccountRow>, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let mut stmt = conn.prepare(
        "SELECT id, email, display_name, avatar_url, color, is_primary, added_at, poll_interval_seconds, last_synced_at, health_status, health_message 
         FROM accounts ORDER BY added_at ASC"
    ).map_err(|e| e.to_string())?;
    
    let rows = stmt.query_map([], |row| {
        Ok(StoredAccountRow {
            id: row.get(0)?,
            email: row.get(1)?,
            display_name: row.get(2)?,
            avatar_url: row.get(3)?,
            color: row.get(4)?,
            is_primary: row.get::<_, i32>(5)? != 0,
            added_at: row.get(6)?,
            poll_interval_seconds: row.get(7)?,
            last_synced_at: row.get(8)?,
            health_status: row.get(9)?,
            health_message: row.get(10)?,
        })
    }).map_err(|e| e.to_string())?;

    let mut list = Vec::new();
    for r in rows {
        list.push(r.map_err(|e| e.to_string())?);
    }
    Ok(list)
}

pub fn upsert_emails(app_handle: &AppHandle, emails: &[StoredEmailRow]) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let mut conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx.prepare(
            "INSERT OR IGNORE INTO emails (id, account_id, thread_id, from_email, from_name, subject, snippet, body_html, body_text, is_read, is_starred, labels, category, received_at, snoozed_until, \"references\")
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).map_err(|e| e.to_string())?;

        for email in emails {
            let affected = stmt.execute(rusqlite::params![
                email.id,
                email.account_id,
                email.thread_id,
                email.from_email,
                email.from_name,
                email.subject,
                email.snippet,
                email.body_html,
                email.body_text,
                if email.is_read { 1 } else { 0 },
                if email.is_starred { 1 } else { 0 },
                email.labels,
                email.category,
                email.received_at,
                email.snoozed_until,
                email.references,
            ]).map_err(|e| e.to_string())?;
            println!("DATABASE: upsert_emails - inserted {} rows for ID {}", affected, email.id);
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    
    // Print total count right after commit
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM emails", [], |r| r.get(0)).unwrap_or(0);
    println!("DATABASE: upsert_emails - Total emails in DB after commit: {}", count);
    Ok(())
}

pub fn get_emails(
    app_handle: &AppHandle,
    account_id: Option<&str>,
    category: Option<&str>,
    limit: i64,
    offset: i64,
) -> Result<Vec<StoredEmailRow>, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let now = chrono::Utc::now().timestamp();
    
    let mut query = "SELECT id, account_id, thread_id, from_email, from_name, subject, snippet, body_html, body_text, is_read, is_starred, labels, category, received_at, snoozed_until, \"references\" FROM emails WHERE (snoozed_until IS NULL OR snoozed_until <= ?)".to_string();
    
    let mut params: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Integer(now)];

    if let Some(acc_id) = account_id {
        query.push_str(" AND account_id = ?");
        params.push(rusqlite::types::Value::Text(acc_id.to_string()));
    }

    if let Some(cat) = category {
        query.push_str(" AND category = ?");
        params.push(rusqlite::types::Value::Text(cat.to_string()));
    }

    query.push_str(" ORDER BY received_at DESC LIMIT ? OFFSET ?");
    params.push(rusqlite::types::Value::Integer(limit));
    params.push(rusqlite::types::Value::Integer(offset));

    let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
    
    let param_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p as &dyn rusqlite::ToSql).collect();

    let rows = stmt.query_map(&*param_refs, |row| {
        Ok(StoredEmailRow {
            id: row.get(0)?,
            account_id: row.get(1)?,
            thread_id: row.get(2)?,
            from_email: row.get(3)?,
            from_name: row.get(4)?,
            subject: row.get(5)?,
            snippet: row.get(6)?,
            body_html: row.get(7)?,
            body_text: row.get(8)?,
            is_read: row.get::<_, i32>(9)? != 0,
            is_starred: row.get::<_, i32>(10)? != 0,
            labels: row.get(11)?,
            category: row.get(12)?,
            received_at: row.get(13)?,
            snoozed_until: row.get(14)?,
            references: row.get(15)?,
        })
    }).map_err(|e| e.to_string())?;

    let mut list = Vec::new();
    for r in rows {
        list.push(r.map_err(|e| e.to_string())?);
    }
    Ok(list)
}

pub fn get_email_by_id(
    app_handle: &AppHandle,
    email_id: &str,
    account_id: &str,
) -> Result<Option<StoredEmailRow>, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let mut stmt = conn.prepare(
        "SELECT id, account_id, thread_id, from_email, from_name, subject, snippet, body_html, body_text, is_read, is_starred, labels, category, received_at, snoozed_until, \"references\" 
         FROM emails WHERE id = ? AND account_id = ?"
    ).map_err(|e| e.to_string())?;

    let mut rows = stmt.query_map(rusqlite::params![email_id, account_id], |row| {
        Ok(StoredEmailRow {
            id: row.get(0)?,
            account_id: row.get(1)?,
            thread_id: row.get(2)?,
            from_email: row.get(3)?,
            from_name: row.get(4)?,
            subject: row.get(5)?,
            snippet: row.get(6)?,
            body_html: row.get(7)?,
            body_text: row.get(8)?,
            is_read: row.get::<_, i32>(9)? != 0,
            is_starred: row.get::<_, i32>(10)? != 0,
            labels: row.get(11)?,
            category: row.get(12)?,
            received_at: row.get(13)?,
            snoozed_until: row.get(14)?,
            references: row.get(15)?,
        })
    }).map_err(|e| e.to_string())?;

    if let Some(r) = rows.next() {
        Ok(Some(r.map_err(|e| e.to_string())?))
    } else {
        Ok(None)
    }
}

pub fn update_email_body(
    app_handle: &AppHandle,
    email_id: &str,
    account_id: &str,
    body_html: Option<&str>,
    body_text: Option<&str>,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE emails SET body_html = ?, body_text = ? WHERE id = ? AND account_id = ?",
        rusqlite::params![body_html, body_text, email_id, account_id],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn mark_email_read(
    app_handle: &AppHandle,
    email_id: &str,
    account_id: &str,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE emails SET is_read = 1 WHERE id = ? AND account_id = ?",
        rusqlite::params![email_id, account_id],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn get_unread_count(app_handle: &AppHandle, account_id: &str) -> Result<i64, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM emails WHERE is_read = 0 AND account_id = ? AND (snoozed_until IS NULL OR snoozed_until <= ?)",
        rusqlite::params![account_id, chrono::Utc::now().timestamp()],
        |row| row.get(0),
    ).map_err(|e| e.to_string())?;

    Ok(count)
}

pub fn get_notification_rule(
    app_handle: &AppHandle,
    account_id: &str,
) -> Result<NotificationRuleRow, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.query_row(
        "SELECT account_id, enabled, vip_only, vip_senders, quiet_hours_enabled, quiet_hours_start, quiet_hours_end, allowed_categories 
         FROM notification_rules WHERE account_id = ?",
        rusqlite::params![account_id],
        |row| {
            Ok(NotificationRuleRow {
                account_id: row.get(0)?,
                enabled: row.get::<_, i32>(1)? != 0,
                vip_only: row.get::<_, i32>(2)? != 0,
                vip_senders: row.get(3)?,
                quiet_hours_enabled: row.get::<_, i32>(4)? != 0,
                quiet_hours_start: row.get(5)?,
                quiet_hours_end: row.get(6)?,
                allowed_categories: row.get(7)?,
            })
        }
    ).map_err(|e| e.to_string())
}

pub fn upsert_notification_rule(
    app_handle: &AppHandle,
    rule: &NotificationRuleRow,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT OR REPLACE INTO notification_rules (account_id, enabled, vip_only, vip_senders, quiet_hours_enabled, quiet_hours_start, quiet_hours_end, allowed_categories)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        rusqlite::params![
            rule.account_id,
            if rule.enabled { 1 } else { 0 },
            if rule.vip_only { 1 } else { 0 },
            rule.vip_senders,
            if rule.quiet_hours_enabled { 1 } else { 0 },
            rule.quiet_hours_start,
            rule.quiet_hours_end,
            rule.allowed_categories,
        ],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn insert_default_notification_rules(app_handle: &AppHandle) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let mut stmt = conn.prepare(
        "SELECT id, is_primary FROM accounts WHERE id NOT IN (SELECT account_id FROM notification_rules)"
    ).map_err(|e| e.to_string())?;
    
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i32>(1)? != 0))
    }).map_err(|e| e.to_string())?;

    for r in rows {
        let (account_id, is_primary) = r.map_err(|e| e.to_string())?;
        let enabled = if is_primary { 0 } else { 1 };
        conn.execute(
            "INSERT INTO notification_rules (account_id, enabled, vip_only, vip_senders, quiet_hours_enabled, quiet_hours_start, quiet_hours_end, allowed_categories)
             VALUES (?, ?, ?, '[]', 0, '22:00', '08:00', '[\"primary\"]')",
            rusqlite::params![account_id, enabled, 0],
        ).map_err(|e| e.to_string())?;
    }

    Ok(())
}

pub fn snooze_email(
    app_handle: &AppHandle,
    email_id: &str,
    account_id: &str,
    snooze_until: i64,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let now = chrono::Utc::now().timestamp();

    conn.execute(
        "INSERT OR REPLACE INTO snoozed_emails (email_id, account_id, snoozed_until, snoozed_at)
         VALUES (?, ?, ?, ?)",
        rusqlite::params![email_id, account_id, snooze_until, now],
    ).map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE emails SET snoozed_until = ? WHERE id = ? AND account_id = ?",
        rusqlite::params![snooze_until, email_id, account_id],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn get_due_snoozed_emails(app_handle: &AppHandle) -> Result<Vec<(String, String)>, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let now = chrono::Utc::now().timestamp();

    let mut stmt = conn.prepare("SELECT email_id, account_id FROM snoozed_emails WHERE snoozed_until <= ?").map_err(|e| e.to_string())?;
    
    let rows = stmt.query_map(rusqlite::params![now], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }).map_err(|e| e.to_string())?;

    let mut list = Vec::new();
    for r in rows {
        list.push(r.map_err(|e| e.to_string())?);
    }
    Ok(list)
}

pub fn clear_expired_snoozes(app_handle: &AppHandle) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let mut conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let now = chrono::Utc::now().timestamp();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    {
        tx.execute(
            "UPDATE emails SET snoozed_until = NULL WHERE id IN (SELECT email_id FROM snoozed_emails WHERE snoozed_until <= ?)",
            rusqlite::params![now],
        ).map_err(|e| e.to_string())?;

        tx.execute(
            "DELETE FROM snoozed_emails WHERE snoozed_until <= ?",
            rusqlite::params![now],
        ).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn update_poll_interval(
    app_handle: &AppHandle,
    account_id: Option<&str>,
    seconds: i64,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    match account_id {
        Some(id) => {
            conn.execute(
                "UPDATE accounts SET poll_interval_seconds = ? WHERE id = ?",
                rusqlite::params![seconds, id],
            ).map_err(|e| e.to_string())?;
        }
        None => {
            conn.execute(
                "UPDATE accounts SET poll_interval_seconds = ? WHERE is_primary = 0",
                rusqlite::params![seconds],
            ).map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}

pub fn unsnooze_email(
    app_handle: &AppHandle,
    email_id: &str,
    account_id: &str,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let mut conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    {
        tx.execute(
            "UPDATE emails SET snoozed_until = NULL WHERE id = ? AND account_id = ?",
            rusqlite::params![email_id, account_id],
        ).map_err(|e| e.to_string())?;

        tx.execute(
            "DELETE FROM snoozed_emails WHERE email_id = ? AND account_id = ?",
            rusqlite::params![email_id, account_id],
        ).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn update_account_color(
    app_handle: &AppHandle,
    account_id: &str,
    color: &str,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE accounts SET color = ? WHERE id = ?",
        rusqlite::params![color, account_id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoredTemplateRow {
    pub id: String,
    pub name: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

pub fn get_all_templates(app_handle: &AppHandle) -> Result<Vec<StoredTemplateRow>, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare("SELECT id, name, body, created_at, updated_at FROM reply_templates ORDER BY created_at ASC").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| {
        Ok(StoredTemplateRow {
            id: row.get(0)?,
            name: row.get(1)?,
            body: row.get(2)?,
            created_at: row.get(3)?,
            updated_at: row.get(4)?,
        })
    }).map_err(|e| e.to_string())?;
    let mut list = Vec::new();
    for r in rows {
        list.push(r.map_err(|e| e.to_string())?);
    }
    Ok(list)
}

pub fn insert_template(
    app_handle: &AppHandle,
    id: &str,
    name: &str,
    body: &str,
    created_at: i64,
    updated_at: i64,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO reply_templates (id, name, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        rusqlite::params![id, name, body, created_at, updated_at],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn update_template(
    app_handle: &AppHandle,
    id: &str,
    name: &str,
    body: &str,
    updated_at: i64,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE reply_templates SET name = ?, body = ?, updated_at = ? WHERE id = ?",
        rusqlite::params![name, body, updated_at, id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_template(app_handle: &AppHandle, id: &str) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM reply_templates WHERE id = ?", rusqlite::params![id]).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn remove_email_from_inbox(
    app_handle: &AppHandle,
    email_id: &str,
    account_id: &str,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM emails WHERE id = ? AND account_id = ?",
        rusqlite::params![email_id, account_id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AiSettingsRow {
    pub account_id: String,
    pub ai_filter_enabled: bool,
    pub ai_draft_enabled: bool,
    pub model: String,
}

impl Default for AiSettingsRow {
    fn default() -> Self {
        Self {
            account_id: String::new(),
            ai_filter_enabled: false,
            ai_draft_enabled: false,
            model: "openai/gpt-4o-mini".to_string(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScheduledEmailRow {
    pub id: String,
    pub account_id: String,
    pub to_addresses: String, // JSON string
    pub cc_addresses: String, // JSON string
    pub subject: String,
    pub body_html: String,
    pub in_reply_to: Option<String>,
    pub references: Option<String>,
    pub send_at: i64,
    pub created_at: i64,
    pub status: String,
    pub error_message: Option<String>,
}

pub fn get_ai_settings(app_handle: &AppHandle, account_id: &str) -> Result<AiSettingsRow, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let mut stmt = conn.prepare("SELECT account_id, ai_filter_enabled, ai_draft_enabled, model FROM ai_settings WHERE account_id = ?").map_err(|e| e.to_string())?;
    let mut rows = stmt.query_map(rusqlite::params![account_id], |row| {
        Ok(AiSettingsRow {
            account_id: row.get(0)?,
            ai_filter_enabled: row.get::<_, i32>(1)? != 0,
            ai_draft_enabled: row.get::<_, i32>(2)? != 0,
            model: row.get(3)?,
        })
    }).map_err(|e| e.to_string())?;

    if let Some(r) = rows.next() {
        Ok(r.map_err(|e| e.to_string())?)
    } else {
        Ok(AiSettingsRow {
            account_id: account_id.to_string(),
            ..Default::default()
        })
    }
}

pub fn upsert_ai_settings(app_handle: &AppHandle, settings: &AiSettingsRow) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT OR REPLACE INTO ai_settings (account_id, ai_filter_enabled, ai_draft_enabled, model) VALUES (?, ?, ?, ?)",
        rusqlite::params![
            settings.account_id,
            if settings.ai_filter_enabled { 1 } else { 0 },
            if settings.ai_draft_enabled { 1 } else { 0 },
            settings.model,
        ],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn insert_scheduled_email(app_handle: &AppHandle, row: &ScheduledEmailRow) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT INTO scheduled_emails (id, account_id, to_addresses, cc_addresses, subject, body_html, in_reply_to, \"references\", send_at, created_at, status, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        rusqlite::params![
            row.id,
            row.account_id,
            row.to_addresses,
            row.cc_addresses,
            row.subject,
            row.body_html,
            row.in_reply_to,
            row.references,
            row.send_at,
            row.created_at,
            row.status,
            row.error_message,
        ],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn get_scheduled_emails_by_status(app_handle: &AppHandle, status: &str) -> Result<Vec<ScheduledEmailRow>, String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    let mut stmt = conn.prepare(
        "SELECT id, account_id, to_addresses, cc_addresses, subject, body_html, in_reply_to, \"references\", send_at, created_at, status, error_message
         FROM scheduled_emails WHERE status = ? ORDER BY send_at ASC"
    ).map_err(|e| e.to_string())?;

    let rows = stmt.query_map(rusqlite::params![status], |row| {
        Ok(ScheduledEmailRow {
            id: row.get(0)?,
            account_id: row.get(1)?,
            to_addresses: row.get(2)?,
            cc_addresses: row.get(3)?,
            subject: row.get(4)?,
            body_html: row.get(5)?,
            in_reply_to: row.get(6)?,
            references: row.get(7)?,
            send_at: row.get(8)?,
            created_at: row.get(9)?,
            status: row.get(10)?,
            error_message: row.get(11)?,
        })
    }).map_err(|e| e.to_string())?;

    let mut list = Vec::new();
    for r in rows {
        list.push(r.map_err(|e| e.to_string())?);
    }
    Ok(list)
}

pub fn update_scheduled_email_status(
    app_handle: &AppHandle,
    id: &str,
    status: &str,
    error: Option<&str>,
) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE scheduled_emails SET status = ?, error_message = ? WHERE id = ?",
        rusqlite::params![status, error, id],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn delete_scheduled_email(app_handle: &AppHandle, id: &str) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    let conn = rusqlite::Connection::open(db_path).map_err(|e| e.to_string())?;

    conn.execute("DELETE FROM scheduled_emails WHERE id = ?", rusqlite::params![id]).map_err(|e| e.to_string())?;
    Ok(())
}
