use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};
use tracing::{info, warn};

pub const TRAY_ID: &str = "floattodo-tray";

pub fn setup_tray(app: &AppHandle) -> Result<(), tauri::Error> {
    let show_item = MenuItem::with_id(
        app,
        "tray_toggle_visible",
        "显示 / 隐藏悬浮窗 (Alt+H)",
        true,
        None::<&str>,
    )?;
    let pause_item = MenuItem::with_id(
        app,
        "tray_toggle_pause",
        "开始 / 暂停专注",
        true,
        None::<&str>,
    )?;
    let skip_item = MenuItem::with_id(app, "tray_skip_break", "跳过休息", true, None::<&str>)?;
    let pin_item = MenuItem::with_id(app, "tray_toggle_pin", "切换置顶", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "退出 Verin", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &pause_item,
            &skip_item,
            &pin_item,
            &sep,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Verin · 墨刻时仪")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_toggle_visible" => {
                crate::commands::toggle_window_visibility_native(app);
            }
            "tray_toggle_pause" | "tray_skip_break" | "tray_toggle_pin" => {
                crate::commands::handle_tray_action(app, event.id.as_ref())
            }
            "tray_quit" => {
                info!("Quit requested from system tray");
                crate::commands::checkpoint_before_exit(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::commands::toggle_window_visibility_native(tray.app_handle());
            }
        });

    let tray_icon = tauri::include_image!("icons/tray.png");
    builder = builder.icon(tray_icon);

    match builder.build(app) {
        Ok(_) => {
            info!("System tray icon initialized");
            Ok(())
        }
        Err(e) => {
            warn!(error = %e, "Failed to initialize system tray icon");
            Err(e)
        }
    }
}

pub fn update_tray_tooltip(app: &AppHandle, text: &str) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(text));
    }
}

pub fn focus_existing_main_window(app: &AppHandle) {
    crate::commands::show_window_native(app);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}
