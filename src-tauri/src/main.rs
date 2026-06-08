// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Declare all module stubs created in this session
pub mod auth;
pub mod token_store;
pub mod gmail_client;
pub mod poller;
pub mod notification;
pub mod db;
pub mod tray;
pub mod commands;
pub mod openrouter_client;

const GOOGLE_CLIENT_ID: &str = env!("GOOGLE_CLIENT_ID");
const GOOGLE_CLIENT_SECRET: &str = env!("GOOGLE_CLIENT_SECRET");
const OAUTH_REDIRECT_PORT: u16 = 9004;
const OAUTH_REDIRECT_URI: &str = "http://127.0.0.1:9004/oauth/callback";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            let handle = app.handle().clone();

            // Initialise database
            db::init(&handle).expect("Failed to initialise database");

            // Setup system tray
            tray::setup_tray(&handle).expect("Failed to setup system tray");

            // Start background poller
            tauri::async_runtime::spawn(async move {
                poller::start_poller(handle).await;
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::add_account,
            commands::cancel_oauth_flow,
            commands::remove_account,
            commands::list_accounts,
            commands::get_valid_token,
            commands::fetch_emails,
            commands::fetch_email_body,
            commands::mark_email_read,
            commands::get_unread_counts,
            commands::toggle_starred,
            commands::send_email,
            commands::snooze_email_cmd,
            commands::unsnooze_email,
            commands::get_notification_rule_cmd,
            commands::save_notification_rule,
            commands::set_poll_interval,
            commands::update_account_color,
            commands::search_emails,
            commands::get_templates,
            commands::create_template,
            commands::update_template,
            commands::delete_template,
            commands::trash_email,
            commands::toggle_read,
            commands::save_openrouter_key,
            commands::get_openrouter_key,
            commands::delete_openrouter_key,
            commands::get_ai_settings_cmd,
            commands::save_ai_settings_cmd,
            commands::generate_draft_reply_cmd,
            commands::schedule_email,
            commands::get_scheduled_emails,
            commands::cancel_scheduled_email,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Axiom Mail");
}
