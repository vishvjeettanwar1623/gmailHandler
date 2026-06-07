// tray.rs
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem},
    tray::{TrayIconBuilder, TrayIcon, TrayIconEvent, MouseButton, MouseButtonState},
    AppHandle, Manager, Emitter
};

pub fn setup_tray(app_handle: &AppHandle) -> Result<(), String> {
    let title_item = MenuItemBuilder::with_id("title", "Axiom Mail")
        .enabled(false)
        .build(app_handle)
        .map_err(|e| e.to_string())?;
        
    let sep1 = PredefinedMenuItem::separator(app_handle).map_err(|e| e.to_string())?;
    
    let open_item = MenuItemBuilder::with_id("open", "Open")
        .build(app_handle)
        .map_err(|e| e.to_string())?;
        
    let settings_item = MenuItemBuilder::with_id("settings", "Settings")
        .build(app_handle)
        .map_err(|e| e.to_string())?;
        
    let sep2 = PredefinedMenuItem::separator(app_handle).map_err(|e| e.to_string())?;
    
    let quit_item = MenuItemBuilder::with_id("quit", "Quit")
        .build(app_handle)
        .map_err(|e| e.to_string())?;

    let menu = MenuBuilder::new(app_handle)
        .item(&title_item)
        .item(&sep1)
        .item(&open_item)
        .item(&settings_item)
        .item(&sep2)
        .item(&quit_item)
        .build()
        .map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(false);

    if let Some(icon) = app_handle.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    let _tray = builder
        .on_menu_event(|app: &AppHandle, event| {
            match event.id.as_ref() {
                "open" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
                "settings" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                        let _ = app.emit("navigate_to_settings", ());
                    }
                }
                "quit" => {
                    std::process::exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray: &TrayIcon, event| {
            if let TrayIconEvent::Click { button, button_state, .. } = event {
                if button == MouseButton::Left && button_state == MouseButtonState::Up {
                    let app = tray.app_handle();
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
        })
        .build(app_handle)
        .map_err(|e| e.to_string())?;

    Ok(())
}

pub fn update_tray_badge(app_handle: &AppHandle, total_unread: i64) {
    if let Some(tray) = app_handle.tray_by_id("main") {
        let tooltip = if total_unread == 0 {
            "Axiom Mail".to_string()
        } else {
            format!("Axiom Mail — {} unread", total_unread)
        };
        let _ = tray.set_tooltip(Some(tooltip));
        
        #[cfg(target_os = "macos")]
        {
            let _ = app_handle.set_badge_count(total_unread as i32);
        }
    }
}
