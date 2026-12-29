use crate::AppState;
use floattodo_core::domain::models::PomodoroPhase;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const REPO: &str = "https://github.com/ban-code-art/Verin";
static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[tauri::command]
pub fn open_repository() -> Result<(), String> {
    std::process::Command::new("explorer.exe")
        .arg(REPO)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

async fn latest(app: &AppHandle) -> Result<Option<Update>, String> {
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let result = updater.check().await.map_err(|e| e.to_string())?;
    if let Some(update) = &result {
        let v = &update.version;
        if update.download_url.as_str()
            != format!("{REPO}/releases/download/v{v}/Verin_{v}_x64-setup.exe")
        {
            return Err("Unexpected release URL".into());
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(latest(&app).await?.map(|u| u.version))
}

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    let _install = INSTALL.try_lock().map_err(|_| "busy")?;
    let mut update = latest(&app)
        .await?
        .filter(|u| u.version == version)
        .ok_or("changed")?;
    update.timeout = Some(Duration::from_secs(180));
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    // A timer may have started while the signed installer was downloading.
    let state = app.state::<AppState>();
    let mut guard = state.core.lock().map_err(|_| "busy")?;
    let core = &mut *guard;
    if core.engine.runtime.state != PomodoroPhase::Idle
        || core.drag.is_some()
        || core.resize.is_some()
    {
        return Err("busy".into());
    }
    #[cfg(windows)]
    if core.tour_stage.is_some() || core.morph_canvas.is_some() {
        return Err("busy".into());
    }
    core.engine
        .checkpoint(&core.conn)
        .map_err(|e| e.to_string())?;
    update.install(bytes).map_err(|e| e.to_string())
}
