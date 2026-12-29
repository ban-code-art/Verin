use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tracing::{info, warn};

pub const FALLBACK_HOTKEY: &str = "Ctrl+Alt+H";

#[derive(Debug, Clone)]
pub struct HotkeyRegistration {
    pub effective: String,
    pub used_fallback: bool,
}

/// Registers the requested global hide/show hotkey; automatically falls back to `Ctrl+Alt+H`
/// if occupied by Windows or another application.
pub fn register_toggle_hotkey(app: &AppHandle, preferred: &str) -> HotkeyRegistration {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let primary = if preferred.trim().is_empty() {
        "Alt+H"
    } else {
        preferred.trim()
    };

    if try_register(app, primary) {
        info!(hotkey = primary, "Registered global toggle hotkey");
        return HotkeyRegistration {
            effective: primary.to_string(),
            used_fallback: false,
        };
    }

    warn!(
        hotkey = primary,
        fallback = FALLBACK_HOTKEY,
        "Primary hotkey occupied; trying fallback"
    );
    if primary != FALLBACK_HOTKEY && try_register(app, FALLBACK_HOTKEY) {
        info!(
            hotkey = FALLBACK_HOTKEY,
            "Registered fallback global toggle hotkey"
        );
        return HotkeyRegistration {
            effective: FALLBACK_HOTKEY.to_string(),
            used_fallback: true,
        };
    }

    warn!("Both primary and fallback global hotkeys could not be registered");
    HotkeyRegistration {
        effective: "未绑定（可使用托盘图标）".to_string(),
        used_fallback: true,
    }
}

fn try_register(app: &AppHandle, shortcut_str: &str) -> bool {
    let gs = app.global_shortcut();
    gs.on_shortcut(shortcut_str, |app_handle, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            crate::commands::toggle_window_visibility_native(app_handle);
        }
    })
    .is_ok()
}
