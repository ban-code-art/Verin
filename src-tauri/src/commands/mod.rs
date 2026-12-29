use std::sync::{Arc, Mutex};

use floattodo_core::domain::clock::SystemClock;
use floattodo_core::domain::models::{
    capsule_border_radius_logical, AppSettings, FinishRequestOutcome, FocusSession, LaterItem,
    PomodoroPhase, QuickCompleteOutcome, ResetRoundOutcome, RuntimeSnapshot, SessionPageDto,
    StatsSummary, TaskItem, WindowSurface, CAPSULE_DEFAULT_HEIGHT, CAPSULE_DEFAULT_WIDTH,
    CAPSULE_MAX_HEIGHT, CAPSULE_MAX_WIDTH, CAPSULE_MIN_HEIGHT, CAPSULE_MIN_WIDTH,
};
use floattodo_core::domain::pomodoro::{FinishChoice, PomodoroEngine, TickEffect};
use floattodo_core::infra::error::AppError;
use floattodo_core::infra::paths::AppPaths;
use floattodo_core::storage::{db, recovery, repo};
use floattodo_core::window::spatial::{
    bounds_for_surface, clamp_drag_with_absorption, clamp_rect, compute_adaptive_target,
    compute_height_adjusted_rect, compute_morph_union, compute_resized_capsule_rect,
    logical_to_physical, resolve_hidden_origin, resolve_transition_target, RectF, ResizeEdge,
    SavedWindowPos, WorkArea,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    AppHandle, Emitter, Manager, State,
};
use tracing::{error, info};

use crate::system::{hotkey, tray};

#[cfg(windows)]
use crate::window::win32::{self, AuxiliaryWindow};
#[cfg(windows)]
use windows::Win32::Foundation::HWND;

pub struct DragSession {
    pub origin_x: f64,
    pub origin_y: f64,
    pub start_cursor_x: i32,
    pub start_cursor_y: i32,
    pub win_w: f64,
    pub win_h: f64,
}

pub struct ResizeSession {
    pub frame_id: u64,
    pub edge: ResizeEdge,
    pub origin: RectF,
    pub canvas: RectF,
    pub start_cursor_x: i32,
    pub start_cursor_y: i32,
    pub dpi_scale: f64,
    pub bounds: WorkArea,
    pub monitor_id: String,
}

#[derive(Debug, Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct ResizeCanvasDto {
    pub frame_id: u64,
    pub canvas: RectF,
    pub origin: RectF,
    pub dpi_scale: f64,
    pub min_w: f64,
    pub max_w: f64,
    pub min_h: f64,
    pub max_h: f64,
}

#[derive(Debug, Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct ResizeStepDto {
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct TourStageBoundsDto {
    pub frame_id: u64,
    pub app_x: f64,
    pub app_y: f64,
    pub stage_w: f64,
    pub stage_h: f64,
}

#[cfg(windows)]
#[derive(Debug, Clone, Copy)]
pub struct TourStageBackup {
    pub frame_id: u64,
    pub origin_rect: RectF,
    pub was_visible: bool,
}

pub struct DeletedSessionBackup {
    pub session: FocusSession,
    pub deleted_at_ms: i64,
}

pub struct SharedCore {
    pub conn: Connection,
    pub engine: PomodoroEngine,
    pub paths: AppPaths,
    pub effective_hotkey: String,
    pub recovery_notice: Option<String>,
    pub last_stat_day: i32,
    pub last_deleted_session: Option<DeletedSessionBackup>,
    pub drag: Option<DragSession>,
    pub resize: Option<ResizeSession>,
    pub standard_height_logical: f64,
    pub anchored_capsule_rect: Option<RectF>,
    pub anchored_capsule_monitor: Option<String>,
    pub anchored_capsule_dpi: Option<f64>,
    pub capsule_overlaps_taskbar: bool,
    #[cfg(windows)]
    pub bridge: AuxiliaryWindow,
    #[cfg(windows)]
    pub bridge_phase: Option<(u64, bool)>,
    #[cfg(windows)]
    pub native_surface: Option<WindowSurface>,
    #[cfg(windows)]
    pub morph_canvas: Option<MorphCanvasDto>,
    #[cfg(windows)]
    pub next_morph_id: u64,
    #[cfg(windows)]
    pub slip_origin: Option<RectF>,
    #[cfg(windows)]
    pub warning_card_origin: Option<(RectF, bool)>,
    #[cfg(windows)]
    pub tooltip: AuxiliaryWindow,
    #[cfg(windows)]
    pub toast: AuxiliaryWindow,
    #[cfg(windows)]
    pub tour_stage: Option<TourStageBackup>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MorphCanvasDto {
    pub id: u64,
    pub canvas: RectF,
    pub from: RectF,
    pub to: RectF,
    pub work: RectF,
    pub dpi_scale: f64,
    pub surface: WindowSurface,
}

pub struct AppState {
    pub core: Arc<Mutex<SharedCore>>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapStateDto {
    pub version: String,
    pub settings: AppSettings,
    pub tasks: Vec<TaskItem>,
    pub later_items: Vec<LaterItem>,
    pub sessions: Vec<FocusSession>,
    pub runtime: RuntimeSnapshot,
    pub stats: StatsSummary,
    pub effective_hotkey: String,
    pub recovery_notice: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TimerTickDto {
    pub phase_token: i64,
    pub confirmed_sec: f64,
    pub paused_sec: f64,
    pub task_paused_sec: f64,
    pub target_sec: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickCompleteResponseDto {
    pub result: QuickCompleteOutcome,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoQuickCompleteResponseDto {
    pub undone: bool,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetRoundResponseDto {
    pub result: ResetRoundOutcome,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreSessionResponseDto {
    pub restored: bool,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustResultDto {
    pub target_min: i32,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishRequestResponseDto {
    pub result: FinishRequestOutcome,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtendBreakResultDto {
    pub target_sec: i64,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsUpdateResultDto {
    pub settings: AppSettings,
    pub effective_hotkey: String,
    pub hotkey_fallback_used: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsUpdateResponseDto {
    pub result: SettingsUpdateResultDto,
    pub state: BootstrapStateDto,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub focus_min: Option<i32>,
    pub short_break_min: Option<i32>,
    pub long_break_min: Option<i32>,
    pub cycles_per_long: Option<i32>,
    pub strict_mode: Option<bool>,
    pub auto_enter_break: Option<bool>,
    pub auto_start_focus: Option<bool>,
    pub auto_capsule: Option<bool>,
    pub capsule_show_time: Option<bool>,
    pub capsule_show_progress: Option<bool>,
    pub capsule_width: Option<i32>,
    pub capsule_height: Option<i32>,
    pub capsule_custom_size: Option<bool>,
    pub pause_warning_card_enabled: Option<bool>,
    pub sound_enabled: Option<bool>,
    pub sound_volume: Option<i32>,
    pub sound_profile: Option<String>,
    pub theme: Option<String>,
    pub pinned: Option<bool>,
    pub auto_start_os: Option<bool>,
    pub global_hotkey: Option<String>,
}

pub fn init_shared_core(paths: AppPaths) -> Result<SharedCore, AppError> {
    let (conn, db_info) = db::open_and_initialize(&paths)?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    let settings = repo::load_settings(&conn)?;
    let saved_rt = repo::load_runtime_state(&conn, settings.focus_min, now_ms)?;
    let (recovered_rt, mut notice) =
        recovery::recover_runtime_state(&conn, &settings, saved_rt, now_ms)?;

    if db_info.recovered_from_corrupt {
        let msg = if let Some(b) = db_info.backup_restored_from {
            format!("检测到数据库损坏，已自动从备份 {b} 恢复")
        } else {
            "检测到数据库损坏，已安全初始化新数据库".to_string()
        };
        notice = Some(msg);
    }

    let clock = Arc::new(SystemClock::new());
    let engine = PomodoroEngine::new(settings, recovered_rt, clock);

    let last_stat_day = repo::local_stat_day_from_ms(now_ms);

    Ok(SharedCore {
        conn,
        engine,
        paths,
        effective_hotkey: "Alt+H".to_string(),
        recovery_notice: notice,
        last_stat_day,
        last_deleted_session: None,
        drag: None,
        resize: None,
        standard_height_logical: 456.0,
        anchored_capsule_rect: None,
        anchored_capsule_monitor: None,
        anchored_capsule_dpi: None,
        capsule_overlaps_taskbar: false,
        #[cfg(windows)]
        bridge: AuxiliaryWindow::new(),
        #[cfg(windows)]
        bridge_phase: None,
        #[cfg(windows)]
        native_surface: None,
        #[cfg(windows)]
        morph_canvas: None,
        #[cfg(windows)]
        next_morph_id: 0,
        #[cfg(windows)]
        slip_origin: None,
        #[cfg(windows)]
        warning_card_origin: None,
        #[cfg(windows)]
        tooltip: AuxiliaryWindow::new(),
        #[cfg(windows)]
        toast: AuxiliaryWindow::new(),
        #[cfg(windows)]
        tour_stage: None,
    })
}

pub fn build_bootstrap_dto(
    core: &SharedCore,
    consume_notice: bool,
) -> Result<BootstrapStateDto, AppError> {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let tasks = repo::list_tasks(&core.conn)?;
    let later_items = repo::list_later_items(&core.conn)?;
    let sessions = repo::list_focus_sessions(&core.conn, 40)?;
    let stats = repo::get_stats_summary(&core.conn, now_ms)?;
    let notice = if consume_notice {
        core.recovery_notice.clone()
    } else {
        None
    };

    Ok(BootstrapStateDto {
        version: env!("CARGO_PKG_VERSION").to_string(),
        settings: core.engine.settings.clone(),
        tasks,
        later_items,
        sessions,
        runtime: core.engine.synced_runtime_snapshot(),
        stats,
        effective_hotkey: core.effective_hotkey.clone(),
        recovery_notice: notice,
    })
}

fn format_tray_tooltip(rt: &RuntimeSnapshot) -> String {
    let hid = if rt.capsule_visible {
        ""
    } else {
        "（已隐藏）"
    };
    match rt.state {
        PomodoroPhase::Idle => format!("Verin · 就绪{hid}"),
        PomodoroPhase::BreakDone => format!("Verin · 休息已满{hid}"),
        PomodoroPhase::Paused => {
            let rem = (rt.target_sec as f64 - rt.confirmed_sec).max(0.0).ceil() as i64;
            let mm = rem / 60;
            let ss = rem % 60;
            let psec = rt.task_paused_sec.max(0.0).floor() as i64;
            let pmm = psec / 60;
            let pss = psec % 60;
            format!(
                "Verin · 已停滞 {:02}:{:02}（剩余 {:02}:{:02}）{hid}",
                pmm, pss, mm, ss
            )
        }
        PomodoroPhase::Focusing
        | PomodoroPhase::Overlearning
        | PomodoroPhase::ShortBreak
        | PomodoroPhase::LongBreak => {
            let rem = (rt.target_sec as f64 - rt.confirmed_sec).max(0.0).ceil() as i64;
            let mm = rem / 60;
            let ss = rem % 60;
            let label = match rt.state {
                PomodoroPhase::Focusing => "专注中",
                PomodoroPhase::Overlearning => "复盘中",
                PomodoroPhase::ShortBreak | PomodoroPhase::LongBreak => "休息中",
                _ => "就绪",
            };
            format!("Verin · {:02}:{:02} · {label}{hid}", mm, ss)
        }
    }
}

pub fn sync_tray_tooltip(app: &AppHandle, core: &SharedCore) {
    let snap = core.engine.synced_runtime_snapshot();
    tray::update_tray_tooltip(app, &format_tray_tooltip(&snap));
}

fn surface_logical_size(
    surface: WindowSurface,
    settings: &AppSettings,
    standard_h: f64,
) -> (f64, f64) {
    match surface {
        WindowSurface::Capsule => settings.effective_capsule_logical_size(),
        WindowSurface::Rest => (376.0, 344.0),
        WindowSurface::Standard => (376.0, standard_h.clamp(160.0, 560.0)),
    }
}

#[cfg(windows)]
fn get_main_hwnd(app: &AppHandle) -> Option<HWND> {
    let win = app.get_webview_window("main")?;
    win.hwnd().ok().map(|h| HWND(h.0))
}

#[cfg(windows)]
fn ensure_window_above_taskbar(hwnd: HWND, core: &SharedCore) {
    if core.engine.settings.pinned
        && core.engine.runtime.capsule_visible
        && win32::is_taskbar_above_window(hwnd)
    {
        win32::bring_above_taskbar(hwnd);
    }
}

#[cfg(windows)]
fn valid_anchored_capsule(core: &SharedCore, monitor_id: &str, dpi: f64) -> Option<RectF> {
    let rect = core.anchored_capsule_rect?;
    if core.anchored_capsule_monitor.as_deref() == Some(monitor_id)
        && core
            .anchored_capsule_dpi
            .is_some_and(|d| (d - dpi).abs() < 0.01)
    {
        Some(rect)
    } else {
        None
    }
}

#[cfg(windows)]
fn target_native_rect(hwnd: HWND, core: &SharedCore, surface: WindowSurface) -> Option<RectF> {
    let online = win32::connected_monitor_ids();
    let saved_cap_entry = repo::load_window_position_with_timestamp(&core.conn, "capsule")
        .ok()
        .flatten();
    let saved_std_entry = repo::load_window_position_with_timestamp(&core.conn, "standard")
        .ok()
        .flatten();

    // Pick the saved monitor if online so secondary monitors are restored accurately on startup.
    let preferred_monitor = match surface {
        WindowSurface::Capsule | WindowSurface::Rest => saved_cap_entry
            .as_ref()
            .and_then(|(p, _)| win32::find_monitor_by_id(&p.monitor_id)),
        WindowSurface::Standard => {
            let cap_ts = saved_cap_entry.as_ref().map(|(_, ts)| *ts).unwrap_or(-1);
            let std_ts = saved_std_entry.as_ref().map(|(_, ts)| *ts).unwrap_or(-1);
            if std_ts >= cap_ts {
                saved_std_entry
                    .as_ref()
                    .and_then(|(p, _)| win32::find_monitor_by_id(&p.monitor_id))
                    .or_else(|| {
                        saved_cap_entry
                            .as_ref()
                            .and_then(|(p, _)| win32::find_monitor_by_id(&p.monitor_id))
                    })
            } else {
                saved_cap_entry
                    .as_ref()
                    .and_then(|(p, _)| win32::find_monitor_by_id(&p.monitor_id))
                    .or_else(|| {
                        saved_std_entry
                            .as_ref()
                            .and_then(|(p, _)| win32::find_monitor_by_id(&p.monitor_id))
                    })
            }
        }
    };

    let mon = preferred_monitor.or_else(|| win32::get_window_monitor(hwnd))?;
    let work = mon.work_area;
    let capsule_bounds = bounds_for_surface(WindowSurface::Capsule, mon.monitor_area, work);
    let dpi = work.dpi_scale;
    let (lw, lh) =
        surface_logical_size(surface, &core.engine.settings, core.standard_height_logical);
    let pw = logical_to_physical(lw, dpi);
    let ph = logical_to_physical(lh, dpi);

    let (cap_lw, cap_lh) = core.engine.settings.effective_capsule_logical_size();
    let cap_pw = logical_to_physical(cap_lw, dpi);
    let cap_ph = logical_to_physical(cap_lh, dpi);
    let std_pw = logical_to_physical(376.0, dpi);
    let std_ph = logical_to_physical(core.standard_height_logical.clamp(160.0, 560.0), dpi);

    let saved_cap = saved_cap_entry.as_ref().map(|(p, _)| p);
    let saved_std = saved_std_entry.as_ref().map(|(p, _)| p);
    let cap_ts = saved_cap_entry.as_ref().map(|(_, ts)| *ts).unwrap_or(-1);
    let std_ts = saved_std_entry.as_ref().map(|(_, ts)| *ts).unwrap_or(-1);

    let anchor_cap = valid_anchored_capsule(core, &mon.monitor_id, dpi);

    let target_rect = match surface {
        WindowSurface::Capsule => {
            if let Some(orig) = anchor_cap {
                resolve_transition_target(
                    orig,
                    WindowSurface::Capsule,
                    pw,
                    ph,
                    Some(orig),
                    mon.monitor_area,
                    work,
                )
            } else if std_ts > cap_ts {
                if let Some(pos) =
                    saved_std.filter(|p| p.is_custom && online.contains(&p.monitor_id))
                {
                    let std_rect = clamp_rect(
                        RectF {
                            x: pos.x as f64,
                            y: pos.y as f64,
                            w: std_pw,
                            h: std_ph,
                        },
                        work,
                    );
                    compute_adaptive_target(std_rect, pw, ph, work).rect
                } else {
                    resolve_hidden_origin(saved_cap, pw, ph, capsule_bounds, &online).rect
                }
            } else {
                resolve_hidden_origin(saved_cap, pw, ph, capsule_bounds, &online).rect
            }
        }
        WindowSurface::Rest => {
            let base = anchor_cap.unwrap_or_else(|| {
                resolve_hidden_origin(saved_cap, cap_pw, cap_ph, capsule_bounds, &online).rect
            });
            compute_adaptive_target(base, pw, ph, work).rect
        }
        WindowSurface::Standard => {
            if let Some(orig) = anchor_cap {
                compute_adaptive_target(orig, pw, ph, work).rect
            } else if std_ts >= cap_ts {
                if let Some(pos) =
                    saved_std.filter(|p| p.is_custom && online.contains(&p.monitor_id))
                {
                    clamp_rect(
                        RectF {
                            x: pos.x as f64,
                            y: pos.y as f64,
                            w: pw,
                            h: ph,
                        },
                        work,
                    )
                } else {
                    let base =
                        resolve_hidden_origin(saved_cap, cap_pw, cap_ph, capsule_bounds, &online)
                            .rect;
                    compute_adaptive_target(base, pw, ph, work).rect
                }
            } else if let Some(pos) =
                saved_cap.filter(|p| p.is_custom && online.contains(&p.monitor_id))
            {
                let base = clamp_rect(
                    RectF {
                        x: pos.x as f64,
                        y: pos.y as f64,
                        w: cap_pw,
                        h: cap_ph,
                    },
                    capsule_bounds,
                );
                compute_adaptive_target(base, pw, ph, work).rect
            } else {
                resolve_hidden_origin(None, pw, ph, work, &online).rect
            }
        }
    };

    Some(target_rect)
}

#[cfg(windows)]
pub fn sync_native_window_bounds(app: &AppHandle, core: &mut SharedCore) {
    if core.tour_stage.is_none() {
        sync_tray_tooltip(app, core);
    }
    let Some(hwnd) = get_main_hwnd(app) else {
        return;
    };
    let surface = core.engine.runtime.surface;
    if core.tour_stage.is_some()
        || core.morph_canvas.is_some()
        || core.resize.is_some()
        || core.drag.is_some()
    {
        return;
    }
    // Defer native window resize for all visible surface transitions so the frontend
    // prepares one continuous union morph canvas without snapping or flashing.
    if core.engine.runtime.capsule_visible && core.native_surface.is_some_and(|old| old != surface)
    {
        core.slip_origin = None;
        core.warning_card_origin = None;
        core.tooltip.hide();
        core.toast.hide();
        return;
    }
    if !core.engine.runtime.capsule_visible {
        core.slip_origin = None;
        core.warning_card_origin = None;
    }
    if core.slip_origin.is_some() && core.engine.runtime.capsule_visible {
        return;
    }
    if core.warning_card_origin.is_some() {
        return;
    }
    let Some(target_rect) = target_native_rect(hwnd, core, surface) else {
        return;
    };
    core.native_surface = Some(surface);
    win32::set_window_bounds_physical(hwnd, target_rect, core.engine.settings.pinned);
    let mon = win32::get_window_monitor(hwnd);
    if surface == WindowSurface::Capsule {
        if let Some(ref m) = mon {
            core.anchored_capsule_rect = Some(target_rect);
            core.anchored_capsule_monitor = Some(m.monitor_id.clone());
            core.anchored_capsule_dpi = Some(m.work_area.dpi_scale);
        }
    }
    if core.engine.runtime.capsule_visible {
        win32::show_window_no_activate(hwnd, core.engine.settings.pinned);
        core.capsule_overlaps_taskbar =
            surface == WindowSurface::Capsule && win32::window_overlaps_taskbar(hwnd);
        ensure_window_above_taskbar(hwnd, core);
    } else {
        core.capsule_overlaps_taskbar = false;
        core.tooltip.hide();
        core.toast.hide();
        win32::hide_window_native(hwnd);
    }
}

#[cfg(not(windows))]
pub fn sync_native_window_bounds(_app: &AppHandle, _core: &mut SharedCore) {}

pub fn spawn_background_timer(app: AppHandle, core_arc: Arc<Mutex<SharedCore>>) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_millis(250));
        let mut tick_count: u64 = 0;

        loop {
            interval.tick().await;
            tick_count += 1;

            // Never send synchronous window messages while holding the timer's mutex.
            // The UI thread may be waiting for the same mutex in an IPC command.
            #[cfg(windows)]
            if core_arc.lock().is_ok_and(|c| {
                c.capsule_overlaps_taskbar
                    && c.tour_stage.is_none()
                    && c.engine.settings.pinned
                    && c.engine.runtime.capsule_visible
            }) {
                let shared = core_arc.clone();
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Ok(c) = shared.try_lock() {
                        if c.capsule_overlaps_taskbar
                            && c.tour_stage.is_none()
                            && c.morph_canvas.is_none()
                            && c.resize.is_none()
                        {
                            if let Some(hwnd) = get_main_hwnd(&handle) {
                                ensure_window_above_taskbar(hwnd, &c);
                            }
                        }
                    }
                });
            }

            let (tick_payload, effect, tooltip_opt, snapshot_opt, rollover_backup) = {
                let Ok(mut core) = core_arc.lock() else {
                    continue;
                };
                let core = &mut *core;

                // Midnight rollover check every 5s (even while IDLE / BREAK_DONE)
                let mut rollover_snap: Option<BootstrapStateDto> = None;
                let mut rollover_backup: Option<(std::path::PathBuf, std::path::PathBuf)> = None;
                if tick_count % 20 == 0 {
                    let now_day =
                        repo::local_stat_day_from_ms(chrono::Utc::now().timestamp_millis());
                    if now_day != core.last_stat_day {
                        core.last_stat_day = now_day;
                        rollover_snap = build_bootstrap_dto(core, false).ok();
                        rollover_backup = Some((
                            core.paths.db_path.clone(),
                            core.paths.backups_dir.clone(),
                        ));
                    }
                }

                if !core.engine.runtime.state.is_ticking()
                    && core.engine.runtime.state != PomodoroPhase::Paused
                {
                    (None, TickEffect::None, None, rollover_snap, rollover_backup)
                } else {
                    let eff = match core.engine.tick(&core.conn) {
                        Ok(e) => e,
                        Err(err) => {
                            error!(error = %err, "Background timer tick error");
                            TickEffect::None
                        }
                    };

                    // Periodic 5-second SQLite checkpoint while running
                    if tick_count % 20 == 0 {
                        if let Err(err) = core.engine.checkpoint(&core.conn) {
                            error!(error = %err, "Periodic runtime checkpoint failed");
                        }
                    }

                    let visible = core.engine.runtime.capsule_visible;
                    let tp = if visible || core.engine.runtime.state == PomodoroPhase::Paused {
                        Some(TimerTickDto {
                            phase_token: core.engine.runtime.phase_token,
                            confirmed_sec: core.engine.runtime.confirmed_sec,
                            paused_sec: core.engine.runtime.paused_sec,
                            task_paused_sec: core.engine.runtime.task_paused_sec,
                            target_sec: core.engine.runtime.target_sec,
                        })
                    } else {
                        None
                    };

                    let tip = if tick_count % 4 == 0 || eff != TickEffect::None {
                        Some(format_tray_tooltip(&core.engine.runtime))
                    } else {
                        None
                    };

                    let snap = if eff != TickEffect::None {
                        build_bootstrap_dto(core, false).ok()
                    } else {
                        rollover_snap
                    };

                    (tp, eff, tip, snap, rollover_backup)
                }
            };

            if let Some((db_path, backups_dir)) = rollover_backup {
                std::thread::spawn(move || {
                    if let Ok(backup_conn) = Connection::open(&db_path) {
                        let _ = backup_conn.execute_batch("PRAGMA busy_timeout = 3000;");
                        db::ensure_daily_backup(&backup_conn, &backups_dir);
                    }
                });
            }
            if let Some(tip) = tooltip_opt {
                tray::update_tray_tooltip(&app, &tip);
            }
            if let Some(tp) = tick_payload {
                let _ = app.emit("timer:tick", tp);
            }
            if let Some(snap) = snapshot_opt {
                if effect != TickEffect::None {
                    let shared = core_arc.clone();
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        if let Ok(mut c) = shared.lock() {
                            sync_native_window_bounds(&handle, &mut c);
                        }
                    });
                }
                let _ = app.emit("state:snapshot", &snap);
            }
            match effect {
                TickEffect::FocusCompleted {
                    break_kind,
                    pre_break_surface,
                    auto_enter_break,
                } => {
                    let _ = app.emit(
                        "timer:focus_completed",
                        serde_json::json!({
                            "breakKind": break_kind.as_str(),
                            "autoEnterBreak": auto_enter_break,
                            "fromHidden": pre_break_surface == floattodo_core::domain::models::PreBreakSurface::Hidden
                        }),
                    );
                }
                TickEffect::BreakEnded { was_long, .. } => {
                    let _ = app.emit(
                        "timer:break_ended",
                        serde_json::json!({ "wasLong": was_long }),
                    );
                }
                TickEffect::SleepIgnoredWhilePaused | TickEffect::None => {}
            }
        }
    });
}

#[cfg(windows)]
pub fn install_native_system_hooks(app: AppHandle, core_arc: Arc<Mutex<SharedCore>>) {
    let Some(hwnd) = get_main_hwnd(&app) else {
        return;
    };
    win32::configure_tray_window(hwnd);
    let shared = core_arc.clone();
    win32::watch_shell(move || {
        if let Ok(c) = shared.try_lock() {
            if c.capsule_overlaps_taskbar
                && c.tour_stage.is_none()
                && c.morph_canvas.is_none()
                && c.resize.is_none()
                && c.drag.is_none()
            {
                ensure_window_above_taskbar(hwnd, &c);
            }
        }
    });
    let installed = win32::install_system_event_subclass(hwnd, move |ev| {
        let app_clone = app.clone();
        let core_clone = core_arc.clone();
        // Leave the subclass callback before dispatching to avoid recursive locking.
        tauri::async_runtime::spawn(async move {
            let _ = app_clone.clone().run_on_main_thread(move || match ev {
                win32::NativeSystemEvent::Suspend => {
                    if let Ok(mut guard) = core_clone.lock() {
                        let core = &mut *guard;
                        match core.engine.checkpoint(&core.conn) {
                            Ok(()) => info!("Win32 PBT_APMSUSPEND: saved runtime checkpoint"),
                            Err(err) => error!(error = %err, "Suspend checkpoint failed"),
                        }
                    }
                }
                win32::NativeSystemEvent::Resume => {
                    let snapshot_and_effect = if let Ok(mut guard) = core_clone.lock() {
                        let core = &mut *guard;
                        let eff = core
                            .engine
                            .on_system_resume(&core.conn)
                            .unwrap_or_else(|err| {
                                error!(error = %err, "Resume reconciliation failed");
                                TickEffect::None
                            });
                        sync_native_window_bounds(&app_clone, core);
                        let dto = build_bootstrap_dto(core, false).ok();
                        Some((eff, dto))
                    } else {
                        None
                    };
                    if let Some((eff, dto)) = snapshot_and_effect {
                        info!(
                            ?eff,
                            "Win32 PBT_APMRESUMEAUTOMATIC: reconciled sleep elapsed time"
                        );
                        if let Some(snap) = dto {
                            let _ = app_clone.emit("state:snapshot", &snap);
                        }
                        match eff {
                            TickEffect::FocusCompleted {
                                break_kind,
                                pre_break_surface,
                                auto_enter_break,
                            } => {
                                let _ = app_clone.emit(
                                    "timer:focus_completed",
                                    serde_json::json!({
                                        "breakKind": break_kind.as_str(),
                                        "autoEnterBreak": auto_enter_break,
                                        "fromHidden": pre_break_surface == floattodo_core::domain::models::PreBreakSurface::Hidden
                                    }),
                                );
                            }
                            TickEffect::BreakEnded { was_long, .. } => {
                                let _ = app_clone.emit(
                                    "timer:break_ended",
                                    serde_json::json!({ "wasLong": was_long }),
                                );
                            }
                            TickEffect::SleepIgnoredWhilePaused => {
                                let _ = app_clone.emit("timer:sleep_pause_ignored", ());
                                let _ = app_clone.emit(
                                    "system:toast",
                                    serde_json::json!({ "message": "休眠期间暂停计时已自动暂停计入" }),
                                );
                            }
                            TickEffect::None => {}
                        }
                    }
                }
                win32::NativeSystemEvent::DisplayOrWorkAreaChanged
                | win32::NativeSystemEvent::DpiChanged => {
                    if let Ok(mut guard) = core_clone.lock() {
                        let core = &mut *guard;
                        core.bridge.hide();
                        if let Some(hwnd) = get_main_hwnd(&app_clone) { win32::clip_transition(hwnd,None); }
                        core.morph_canvas = None;
                        core.native_surface = None;
                        core.resize = None;
                        core.anchored_capsule_rect = None;
                        core.slip_origin = None;
                        core.warning_card_origin = None;
                        core.tooltip.hide();
                        core.toast.hide();
                        sync_native_window_bounds(&app_clone, core);
                        let _ = app_clone.emit("window:environment_changed", ());
                        info!(
                            ?ev,
                            "Re-clamped native window bounds after display/DPI change"
                        );
                    }
                }
                win32::NativeSystemEvent::ZOrderChanged => {
                    if let Ok(guard) = core_clone.lock() {
                        if guard.tour_stage.is_none()
                            && guard.engine.settings.pinned
                            && guard.engine.runtime.capsule_visible
                        {
                            if let Some(hwnd) = get_main_hwnd(&app_clone) {
                                ensure_window_above_taskbar(hwnd, &guard);
                            }
                        }
                    }
                }
            });
        });
    });
    if installed {
        info!("Installed Win32 SetWindowSubclass hooks for power/display/DPI events");
    }
}

#[cfg(not(windows))]
pub fn install_native_system_hooks(_app: AppHandle, _core_arc: Arc<Mutex<SharedCore>>) {}

/* ---------- IPC Commands ---------- */

#[tauri::command]
pub fn get_bootstrap_state(state: State<'_, AppState>) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("state lock poisoned".into()))?;
    core.engine.sync_monotonic();
    let dto = build_bootstrap_dto(&core, true)?;
    core.recovery_notice = None;
    Ok(dto)
}

#[tauri::command]
pub fn start_focus(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: Option<Option<i64>>,
) -> Result<BootstrapStateDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    core.engine.start_focus(&core.conn, task_id)?;
    sync_native_window_bounds(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn pause_focus(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    core.engine.pause_focus(&core.conn)?;
    sync_tray_tooltip(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn resume_focus(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    core.engine.resume_focus(&core.conn)?;
    sync_tray_tooltip(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn adjust_active_focus(
    app: AppHandle,
    state: State<'_, AppState>,
    delta_min: i32,
) -> Result<AdjustResultDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    let target_min = core.engine.adjust_active_focus(&core.conn, delta_min)?;
    sync_tray_tooltip(&app, core);
    let dto = build_bootstrap_dto(core, false)?;
    Ok(AdjustResultDto {
        target_min,
        state: dto,
    })
}

#[tauri::command]
pub fn request_finish_focus(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<FinishRequestResponseDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    let result = core.engine.request_finish_focus(&core.conn)?;
    if matches!(result, FinishRequestOutcome::AbortedUnder5m) {
        sync_native_window_bounds(&app, core);
    }
    let dto = build_bootstrap_dto(core, false)?;
    Ok(FinishRequestResponseDto { result, state: dto })
}

#[tauri::command]
pub fn confirm_finish_focus(
    app: AppHandle,
    state: State<'_, AppState>,
    choice: String,
) -> Result<BootstrapStateDto, AppError> {
    let parsed = match choice.as_str() {
        "overlearn" => FinishChoice::Overlearn,
        "early_break" => FinishChoice::EarlyBreak,
        "early_idle" => FinishChoice::EarlyIdle,
        _ => {
            return Err(AppError::Validation(format!(
                "invalid finish choice: {choice}"
            )))
        }
    };
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    core.engine.confirm_finish_focus(&core.conn, parsed)?;
    sync_native_window_bounds(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn finish_overlearning(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    core.engine.finish_overlearning(&core.conn)?;
    sync_native_window_bounds(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn abort_focus(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    core.engine.abort_focus(&core.conn)?;
    sync_native_window_bounds(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn complete_current_task_quick(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<QuickCompleteResponseDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    let result = core.engine.complete_current_task_quick(&core.conn)?;
    if result.exited_pause {
        #[cfg(windows)]
        {
            core.warning_card_origin = None;
        }
        sync_native_window_bounds(&app, core);
    }
    let dto = build_bootstrap_dto(core, false)?;
    Ok(QuickCompleteResponseDto { result, state: dto })
}

#[tauri::command]
pub fn undo_quick_complete(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UndoQuickCompleteResponseDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    let undone = core.engine.undo_quick_complete(&core.conn)?;
    if undone {
        sync_native_window_bounds(&app, core);
    }
    let dto = build_bootstrap_dto(core, false)?;
    Ok(UndoQuickCompleteResponseDto { undone, state: dto })
}

#[tauri::command]
pub fn reset_active_round(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ResetRoundResponseDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    #[cfg(windows)]
    {
        core.warning_card_origin = None;
    }
    let result = core.engine.reset_active_round(&core.conn)?;
    sync_native_window_bounds(&app, core);
    let dto = build_bootstrap_dto(core, false)?;
    Ok(ResetRoundResponseDto { result, state: dto })
}

#[tauri::command]
pub fn extend_break(
    app: AppHandle,
    state: State<'_, AppState>,
    delta_min: i32,
) -> Result<ExtendBreakResultDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    let target_sec = core.engine.extend_break(&core.conn, delta_min)?;
    sync_tray_tooltip(&app, core);
    let dto = build_bootstrap_dto(core, false)?;
    Ok(ExtendBreakResultDto {
        target_sec,
        state: dto,
    })
}

#[tauri::command]
pub fn skip_break(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    let pre = core.engine.runtime.pre_break_surface;
    core.engine.exit_break(&core.conn, true)?;
    if pre != floattodo_core::domain::models::PreBreakSurface::Standard {
        core.engine.runtime.surface = WindowSurface::Capsule;
        core.engine.runtime.capsule_visible =
            pre != floattodo_core::domain::models::PreBreakSurface::Hidden;
        repo::save_runtime_state(&core.conn, &core.engine.runtime)?;
    }
    sync_native_window_bounds(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn start_next_from_break_done(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    core.engine.exit_break(&core.conn, true)?;
    sync_native_window_bounds(&app, core);
    build_bootstrap_dto(core, false)
}

#[tauri::command]
pub fn create_task(
    state: State<'_, AppState>,
    name: String,
    note: String,
    subs: Vec<String>,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let created = repo::create_task(conn, &name, &note, &subs, now_ms)?;
        if engine.runtime.current_task_id.is_none() {
            engine.select_current_task(conn, Some(created.id))?;
        }
        Ok(())
    })?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn update_task(
    state: State<'_, AppState>,
    id: i64,
    name: String,
    note: String,
    subs: Vec<String>,
) -> Result<BootstrapStateDto, AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    repo::update_task(&core.conn, id, &name, &note, &subs, now_ms)?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn toggle_task_done(
    state: State<'_, AppState>,
    id: i64,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        let now_ms = chrono::Utc::now().timestamp_millis();
        if engine.runtime.current_task_id == Some(id) {
            engine.sync_monotonic();
            engine.persist_current_task_pause(conn)?;
        }
        let now_done = repo::toggle_task_done(conn, id, now_ms)?;
        if now_done && engine.runtime.current_task_id == Some(id) {
            let next_open = repo::first_open_task_id(conn)?;
            engine.select_current_task(conn, next_open)?;
        } else if !now_done && engine.runtime.current_task_id == Some(id) {
            engine.sync_current_task_pause(conn)?;
        }
        Ok(())
    })?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn toggle_substep(
    state: State<'_, AppState>,
    task_id: i64,
    sub_id: i64,
) -> Result<BootstrapStateDto, AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    repo::toggle_substep(&core.conn, task_id, sub_id)?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn delete_task(state: State<'_, AppState>, id: i64) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        if engine.runtime.current_task_id == Some(id) {
            let next_open = repo::first_open_task_id_excluding(conn, id)?;
            engine.select_current_task(conn, next_open)?;
        }
        repo::delete_task(conn, id)?;
        Ok(())
    })?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn select_current_task(
    state: State<'_, AppState>,
    task_id: Option<i64>,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core_ref = &mut *core;
    core_ref
        .engine.select_current_task(&core_ref.conn, task_id)?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn add_later_item(
    state: State<'_, AppState>,
    text: String,
) -> Result<BootstrapStateDto, AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    repo::add_later_item(&core.conn, &text, now_ms)?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn promote_later_to_task(
    state: State<'_, AppState>,
    id: i64,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let t = repo::promote_later_to_task(conn, id, now_ms)?;
        if engine.runtime.current_task_id.is_none() {
            engine.select_current_task(conn, Some(t.id))?;
        }
        Ok(())
    })?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn delete_later_item(
    state: State<'_, AppState>,
    id: i64,
) -> Result<BootstrapStateDto, AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    repo::delete_later_item(&core.conn, id)?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn create_manual_session(
    state: State<'_, AppState>,
    task_id: Option<i64>,
    minutes: i32,
    note: String,
    ended_at_ms: Option<i64>,
) -> Result<BootstrapStateDto, AppError> {
    const MIN_VALID_EPOCH_MS: i64 = 1_577_836_800_000; // 2020-01-01T00:00:00Z
    let clean_note = repo::validate_session_note(&note)?;
    let mins = minutes.clamp(5, 180) as i64;
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    let ended_at = match ended_at_ms {
        Some(ts) if ts < MIN_VALID_EPOCH_MS => {
            return Err(AppError::Validation("补录时间无效".into()));
        }
        Some(ts) => ts.min(now_ms),
        None => now_ms,
    };
    let started_at = (ended_at - mins * 60_000).max(0);
    let (resolved_task_id, title) = if let Some(tid) = task_id {
        if let Some(t) = repo::get_task_by_id(&core.conn, tid)? {
            (Some(t.id), t.name)
        } else {
            (None, "自由专注".to_string())
        }
    } else {
        (None, "自由专注".to_string())
    };
    core.last_deleted_session = None;
    repo::insert_session(
        &core.conn,
        &repo::NewSessionInput {
            task_id: resolved_task_id,
            task_title_snapshot: &title,
            kind: "focus",
            status: "completed",
            source: "manual",
            started_at,
            ended_at,
            target_sec: mins * 60,
            actual_sec: mins * 60,
            paused_sec: 0,
            pause_count: 0,
            pomo_credit: 0,
            note: &clean_note,
        },
        now_ms,
    )?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn update_session_note(
    state: State<'_, AppState>,
    id: i64,
    note: String,
) -> Result<BootstrapStateDto, AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    repo::update_session_note(&core.conn, id, &note)?;
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn delete_session(state: State<'_, AppState>, id: i64) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    if let Some(deleted) = repo::delete_session(&core.conn, id, now_ms)? {
        core.last_deleted_session = Some(DeletedSessionBackup {
            session: deleted,
            deleted_at_ms: now_ms,
        });
    }
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn restore_deleted_session(
    state: State<'_, AppState>,
) -> Result<RestoreSessionResponseDto, AppError> {
    const UNDO_WINDOW_MS: i64 = 15_000;
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    let restored = if let Some(backup) = core.last_deleted_session.take() {
        if now_ms - backup.deleted_at_ms <= UNDO_WINDOW_MS {
            repo::restore_session(&core.conn, &backup.session, now_ms)?;
            true
        } else {
            false
        }
    } else {
        false
    };
    let dto = build_bootstrap_dto(&core, false)?;
    Ok(RestoreSessionResponseDto {
        restored,
        state: dto,
    })
}

#[tauri::command]
pub fn get_stats_summary(state: State<'_, AppState>) -> Result<StatsSummary, AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    repo::get_stats_summary(&core.conn, now_ms)
}

#[tauri::command]
pub fn query_focus_sessions(
    state: State<'_, AppState>,
    limit: Option<i64>,
    offset: Option<i64>,
    filter: Option<String>,
) -> Result<SessionPageDto, AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    repo::query_focus_sessions(
        &core.conn,
        limit.unwrap_or(40),
        offset.unwrap_or(0),
        filter.as_deref().unwrap_or("all"),
    )
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: SettingsPatch,
) -> Result<SettingsUpdateResponseDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    let prev_hotkey = core.engine.settings.global_hotkey.clone();
    let prev_pinned = core.engine.settings.pinned;
    let prev_show_time = core.engine.settings.capsule_show_time;
    let prev_cap_size = core.engine.settings.effective_capsule_logical_size();
    let prev_theme = core.engine.settings.theme.clone();
    let prev_autostart = core.engine.settings.auto_start_os;

    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        let s = &mut engine.settings;
        if let Some(v) = patch.focus_min {
            s.focus_min = v;
        }
        if let Some(v) = patch.short_break_min {
            s.short_break_min = v;
        }
        if let Some(v) = patch.long_break_min {
            s.long_break_min = v;
        }
        if let Some(v) = patch.cycles_per_long {
            s.cycles_per_long = v;
        }
        if let Some(v) = patch.strict_mode {
            s.strict_mode = v;
        }
        if let Some(v) = patch.auto_enter_break {
            s.auto_enter_break = v;
        }
        if let Some(v) = patch.auto_start_focus {
            s.auto_start_focus = v;
        }
        if let Some(v) = patch.auto_capsule {
            s.auto_capsule = v;
        }
        if let Some(v) = patch.capsule_show_time {
            s.capsule_show_time = v;
        }
        if let Some(v) = patch.capsule_show_progress {
            s.capsule_show_progress = v;
        }
        if let Some(v) = patch.capsule_width {
            s.capsule_width = v;
        }
        if let Some(v) = patch.capsule_height {
            s.capsule_height = v;
        }
        if let Some(v) = patch.capsule_custom_size {
            s.capsule_custom_size = v;
        }
        if let Some(v) = patch.pause_warning_card_enabled {
            s.pause_warning_card_enabled = v;
        }
        if let Some(v) = patch.sound_enabled {
            s.sound_enabled = v;
        }
        if let Some(v) = patch.sound_volume {
            s.sound_volume = v;
        }
        if let Some(v) = patch.sound_profile {
            s.sound_profile = v;
        }
        if let Some(v) = patch.theme {
            s.theme = v;
        }
        if let Some(v) = patch.pinned {
            s.pinned = v;
        }
        if let Some(v) = patch.auto_start_os {
            s.auto_start_os = v;
        }
        if let Some(v) = patch.global_hotkey {
            s.global_hotkey = v;
        }
        s.clamp_in_place();

        if engine.runtime.state == PomodoroPhase::Idle {
            engine.runtime.target_sec = (engine.settings.focus_min as i64) * 60;
        }
        engine.runtime.cycle_index = engine
            .runtime
            .cycle_index
            .min(engine.settings.cycles_per_long);

        repo::save_settings(conn, &engine.settings, now_ms)?;
        engine.checkpoint(conn)
    })?;

    let mut fallback_used = false;
    if core.engine.settings.global_hotkey != prev_hotkey {
        let reg = hotkey::register_toggle_hotkey(&app, &core.engine.settings.global_hotkey);
        core.effective_hotkey = reg.effective;
        fallback_used = reg.used_fallback;
    }

    if core.engine.settings.auto_start_os != prev_autostart {
        use tauri_plugin_autostart::ManagerExt;
        let autolaunch = app.autolaunch();
        let res = if core.engine.settings.auto_start_os {
            autolaunch.enable()
        } else {
            autolaunch.disable()
        };
        if let Err(err) = res {
            error!(error = %err, "Failed to update Windows autostart registry entry");
            core.engine.settings.auto_start_os = prev_autostart;
            let _ = repo::save_settings(&core.conn, &core.engine.settings, now_ms);
            return Err(AppError::Internal(format!("更新开机自启失败：{err}")));
        }
    }

    if core.engine.settings.pinned != prev_pinned
        || core.engine.settings.capsule_show_time != prev_show_time
        || core.engine.settings.effective_capsule_logical_size() != prev_cap_size
        || core.engine.settings.theme != prev_theme
    {
        sync_native_window_bounds(&app, &mut core);
    }

    let dto = build_bootstrap_dto(&core, false)?;
    Ok(SettingsUpdateResponseDto {
        result: SettingsUpdateResultDto {
            settings: core.engine.settings.clone(),
            effective_hotkey: core.effective_hotkey.clone(),
            hotkey_fallback_used: fallback_used,
        },
        state: dto,
    })
}

#[tauri::command]
pub fn reset_window_positions(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    core.anchored_capsule_rect = None;
    core.anchored_capsule_monitor = None;
    core.anchored_capsule_dpi = None;
    repo::clear_window_positions(&core.conn)?;
    sync_native_window_bounds(&app, &mut core);
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn reset_capsule_size(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    core.engine.settings.capsule_width = CAPSULE_DEFAULT_WIDTH;
    core.engine.settings.capsule_height = CAPSULE_DEFAULT_HEIGHT;
    core.engine.settings.capsule_custom_size = false;
    repo::save_settings(&core.conn, &core.engine.settings, now_ms)?;
    if core.engine.runtime.surface == WindowSurface::Capsule {
        sync_native_window_bounds(&app, &mut core);
    }
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn open_data_dir(state: State<'_, AppState>) -> Result<(), AppError> {
    let core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("explorer")
            .arg(&core.paths.data_dir)
            .spawn();
    }
    Ok(())
}

#[tauri::command]
pub fn set_surface(
    app: AppHandle,
    state: State<'_, AppState>,
    surface: WindowSurface,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    #[cfg(windows)]
    {
        core.slip_origin = None;
        core.warning_card_origin = None;
    }
    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        if surface == WindowSurface::Standard && engine.runtime.state == PomodoroPhase::BreakDone {
            engine.exit_break(conn, false)?;
        }
        engine.runtime.surface = surface;
        engine.runtime.capsule_visible = true;
        engine.checkpoint(conn)
    })?;
    sync_native_window_bounds(&app, &mut core);
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn prepare_morph_canvas(
    app: AppHandle,
    state: State<'_, AppState>,
    target_standard_height: Option<f64>,
) -> Result<MorphCanvasDto, AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        core.drag = None;
        core.resize = None;
        core.warning_card_origin = None;
        if let Some(h) = target_standard_height {
            core.standard_height_logical = h.clamp(160.0, 560.0).round();
        }
        let hwnd = get_main_hwnd(&app)
            .ok_or_else(|| AppError::Window("main window unavailable".into()))?;
        let surface = core.engine.runtime.surface;
        let from_surface = core.native_surface.unwrap_or(surface);

        // If emerging from hidden into Rest, resolve the saved capsule rect on its monitor first.
        let from_hidden_to_rest = core.engine.runtime.pre_break_surface
            == floattodo_core::domain::models::PreBreakSurface::Hidden
            && surface == WindowSurface::Rest
            && !core.morph_canvas.is_some();

        let from = if from_hidden_to_rest {
            target_native_rect(hwnd, &core, WindowSurface::Capsule)
        } else {
            win32::get_window_rect_physical(hwnd)
        }
        .ok_or_else(|| AppError::Window("source bounds unavailable".into()))?;

        // Use the monitor containing `from` (supports multi-monitor cleanly).
        let center_x = (from.x + from.w / 2.0).round() as i32;
        let center_y = (from.y + from.h / 2.0).round() as i32;
        let mon = win32::get_monitor_for_point(center_x, center_y)
            .or_else(|| win32::get_window_monitor(hwnd))
            .ok_or_else(|| AppError::Window("monitor unavailable".into()))?;
        // The canvas must include both taskbar capsule and work-area expanded surfaces.
        let monitor_area = mon.monitor_area;
        let work_area = mon.work_area;
        let dpi = work_area.dpi_scale;

        let from = clamp_rect(from, monitor_area);
        if from_surface == WindowSurface::Capsule && surface != WindowSurface::Capsule {
            core.anchored_capsule_rect = Some(from);
            core.anchored_capsule_monitor = Some(mon.monitor_id.clone());
            core.anchored_capsule_dpi = Some(dpi);
        }

        let (target_lw, target_lh) =
            surface_logical_size(surface, &core.engine.settings, core.standard_height_logical);
        let target_pw = logical_to_physical(target_lw, dpi);
        let target_ph = logical_to_physical(target_lh, dpi);
        let anchor_cap = valid_anchored_capsule(&core, &mon.monitor_id, dpi);
        let to = resolve_transition_target(
            from,
            surface,
            target_pw,
            target_ph,
            anchor_cap,
            monitor_area,
            work_area,
        );

        // Tight bounds let a containing endpoint keep its HWND unchanged.
        // Extra shadow padding used to displace the stale WebView surface by 28 logical px.
        let mut canvas = compute_morph_union(from, to, 0.0);
        let right = (canvas.x + canvas.w).min(monitor_area.right as f64);
        let bottom = (canvas.y + canvas.h).min(monitor_area.bottom as f64);
        canvas.x = canvas.x.max(monitor_area.left as f64);
        canvas.y = canvas.y.max(monitor_area.top as f64);
        canvas.w = (right - canvas.x).max(1.0);
        canvas.h = (bottom - canvas.y).max(1.0);

        if let Some((id, entering)) = core.bridge_phase {
            reveal_frame(&app, &mut core, id, entering);
        }
        core.next_morph_id += 1;
        let plan = MorphCanvasDto {
            id: core.next_morph_id,
            canvas,
            from,
            to,
            work: RectF {
                x: monitor_area.left as f64,
                y: monitor_area.top as f64,
                w: monitor_area.width() as f64,
                h: monitor_area.height() as f64,
            },
            dpi_scale: dpi,
            surface,
        };
        core.tooltip.hide();
        core.toast.hide();
        // Keep the current HWND unchanged until the webview has staged its first frame.
        core.morph_canvas = Some(plan.clone());
        let local = |r: RectF| RectF {
            x: (r.x - canvas.x) / dpi,
            y: (r.y - canvas.y) / dpi,
            w: r.w / dpi,
            h: r.h / dpi,
        };
        Ok(MorphCanvasDto {
            canvas: RectF {
                x: 0.0,
                y: 0.0,
                w: canvas.w / dpi,
                h: canvas.h / dpi,
            },
            from: local(from),
            to: local(to),
            work: local(plan.work),
            ..plan
        })
    }
    #[cfg(not(windows))]
    {
        let _ = (&app, &state, target_standard_height);
        Err(AppError::Window("native morph requires Windows".into()))
    }
}

#[cfg(windows)]
fn reveal_frame(app: &AppHandle, core: &mut SharedCore, id: u64, entering: bool) {
    if core.bridge_phase != Some((id, entering)) {
        return;
    }
    core.bridge_phase = None;
    if entering {
        if let Some(hwnd) = get_main_hwnd(app) {
            win32::clip_transition(hwnd, None);
            win32::dwm_flush();
        }
    }
    core.bridge.hide();
}

#[tauri::command]
pub fn reveal_morph_frame(
    app: AppHandle,
    state: State<'_, AppState>,
    id: u64,
    entering: bool,
) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        reveal_frame(&app, &mut core, id, entering);
    }
    Ok(())
}

// A hidden or suspended WebView may stop delivering animation frames.
#[cfg(windows)]
fn schedule_reveal_fallback(
    app: &AppHandle,
    state: &AppState,
    id: u64,
    entering: bool,
    timeout_ms: u64,
) {
    let handle = app.clone();
    let shared = state.core.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(timeout_ms)).await;
        let _ = handle.clone().run_on_main_thread(move || {
            if let Ok(mut c) = shared.lock() {
                reveal_frame(&handle, &mut c, id, entering);
            }
        });
    });
}

#[tauri::command]
pub fn present_morph_canvas(
    app: AppHandle,
    state: State<'_, AppState>,
    id: u64,
) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        let Some(plan) = core.morph_canvas.as_ref().filter(|p| p.id == id).cloned() else {
            return Ok(());
        };
        let hwnd = get_main_hwnd(&app)
            .ok_or_else(|| AppError::Window("main window unavailable".into()))?;
        let radius = if core.native_surface == Some(WindowSurface::Capsule) {
            capsule_border_radius_logical(plan.from.h / plan.dpi_scale)
        } else {
            22.0
        };
        if win32::get_window_rect_physical(hwnd) == Some(plan.canvas) {
            return Ok(());
        }
        let pinned = core.engine.settings.pinned;
        if core.bridge.hold_frame(
            hwnd,
            plan.from,
            radius * plan.dpi_scale,
            pinned,
        ) {
            // Clip BEFORE SetWindowPos. Otherwise the compositor can present the old
            // texture at the new origin for a frame even with the bridge visible.
            win32::clip_transition(
                hwnd,
                Some(RectF {
                    x: plan.from.x - plan.canvas.x,
                    y: plan.from.y - plan.canvas.y,
                    ..plan.from
                }),
            );
            core.bridge_phase = Some((id, true));
            schedule_reveal_fallback(&app, &state, id, true, 250);
        }
        win32::set_window_bounds_physical(hwnd, plan.canvas, core.engine.settings.pinned);
        win32::ensure_visible_no_activate(hwnd);
    }
    Ok(())
}

#[tauri::command]
pub fn commit_morph_canvas(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Option<u64>,
) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        if id.is_none() {
            core.bridge_phase = None;
            core.bridge.hide();
            if let Some(hwnd) = get_main_hwnd(&app) {
                win32::clip_transition(hwnd, None);
            }
            core.morph_canvas = None;
            core.native_surface = None;
            sync_native_window_bounds(&app, &mut core);
            return Ok(());
        }
        let Some(plan) = core
            .morph_canvas
            .as_ref()
            .filter(|p| Some(p.id) == id)
            .cloned()
        else {
            return Ok(());
        };
        reveal_frame(&app, &mut core, plan.id, true);
        core.morph_canvas = None;
        core.native_surface = Some(plan.surface);
        let hwnd = get_main_hwnd(&app)
            .ok_or_else(|| AppError::Window("main window unavailable".into()))?;
        let center_x = (plan.to.x + plan.to.w / 2.0).round() as i32;
        let center_y = (plan.to.y + plan.to.h / 2.0).round() as i32;
        let mon = win32::get_monitor_for_point(center_x, center_y)
            .or_else(|| win32::get_window_monitor(hwnd))
            .ok_or_else(|| AppError::Window("monitor unavailable".into()))?;
        let bounds = bounds_for_surface(plan.surface, mon.monitor_area, mon.work_area);
        let final_rect = clamp_rect(plan.to, bounds);
        let radius = if plan.surface == WindowSurface::Capsule {
            capsule_border_radius_logical(final_rect.h / plan.dpi_scale)
        } else {
            22.0
        };
        let pinned = core.engine.settings.pinned;
        if win32::get_window_rect_physical(hwnd) != Some(final_rect) {
            if core.engine.runtime.capsule_visible
                && core.bridge.hold_frame(
                    hwnd,
                    final_rect,
                    radius * plan.dpi_scale,
                    pinned,
                )
            {
                core.bridge_phase = Some((plan.id, false));
                schedule_reveal_fallback(&app, &state, plan.id, false, 250);
            } else {
                core.bridge.hide();
            }
            win32::set_window_bounds_physical(hwnd, final_rect, core.engine.settings.pinned);
        }

        if plan.surface == WindowSurface::Capsule {
            core.anchored_capsule_rect = Some(final_rect);
            core.anchored_capsule_monitor = Some(mon.monitor_id.clone());
            core.anchored_capsule_dpi = Some(mon.work_area.dpi_scale);
            let pos = SavedWindowPos {
                x: final_rect.x.round() as i32,
                y: final_rect.y.round() as i32,
                monitor_id: mon.monitor_id.clone(),
                work_sig: bounds.signature(),
                dpi_scale: mon.work_area.dpi_scale,
                is_custom: true,
            };
            let now_ms = chrono::Utc::now().timestamp_millis();
            let _ = repo::save_window_position(&core.conn, "capsule", &pos, now_ms);
        }

        if core.engine.runtime.capsule_visible {
            core.capsule_overlaps_taskbar =
                plan.surface == WindowSurface::Capsule && win32::window_overlaps_taskbar(hwnd);
            ensure_window_above_taskbar(hwnd, &core);
        } else {
            core.capsule_overlaps_taskbar = false;
            win32::hide_window_native(hwnd);
        }
        if core.engine.runtime.surface != plan.surface {
            sync_native_window_bounds(&app, &mut core);
        }
    }
    let _ = (&app, &state, id);
    Ok(())
}

#[tauri::command]
pub fn sync_standard_height(
    app: AppHandle,
    state: State<'_, AppState>,
    logical_height: f64,
) -> Result<(), AppError> {
    let clamped = logical_height.clamp(160.0, 560.0).round();
    let mut guard = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    let core = &mut *guard;
    if (core.standard_height_logical - clamped).abs() >= 2.0 {
        core.standard_height_logical = clamped;
        #[cfg(windows)]
        if core.tour_stage.is_none()
            && core.engine.runtime.surface == WindowSurface::Standard
            && core.native_surface == Some(WindowSurface::Standard)
            && core.morph_canvas.is_none()
            && core.resize.is_none()
            && core.slip_origin.is_none()
            && core.engine.runtime.capsule_visible
        {
            if let Some(hwnd) = get_main_hwnd(&app) {
                if let (Some(cur), Some(mon)) = (
                    win32::get_window_rect_physical(hwnd),
                    win32::get_window_monitor(hwnd),
                ) {
                    let dpi = mon.work_area.dpi_scale;
                    let pw = logical_to_physical(376.0, dpi);
                    let ph = logical_to_physical(clamped, dpi);
                    let next = compute_height_adjusted_rect(cur, pw, ph, mon.work_area);
                    win32::set_window_bounds_physical(hwnd, next, core.engine.settings.pinned);
                }
            }
        }
        #[cfg(not(windows))]
        let _ = &app;
    }
    Ok(())
}

#[tauri::command]
pub fn hide_window(app: AppHandle, state: State<'_, AppState>) -> Result<(), AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    #[cfg(windows)]
    {
        core.slip_origin = None;
        core.warning_card_origin = None;
    }
    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        engine.runtime.capsule_visible = false;
        engine.checkpoint(conn)
    })?;
    sync_native_window_bounds(&app, &mut core);
    let snapshot = build_bootstrap_dto(&core, false)?;
    let _ = app.emit("state:snapshot", snapshot);
    Ok(())
}

#[tauri::command]
pub fn show_window(app: AppHandle, state: State<'_, AppState>) -> Result<(), AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    #[cfg(windows)]
    {
        core.slip_origin = None;
        core.warning_card_origin = None;
    }
    let shared = &mut *core;
    shared.engine.transaction(&shared.conn, |engine, conn| {
        engine.runtime.capsule_visible = true;
        engine.checkpoint(conn)
    })?;
    sync_native_window_bounds(&app, &mut core);
    let snapshot = build_bootstrap_dto(&core, false)?;
    let _ = app.emit("state:snapshot", snapshot);
    Ok(())
}

#[tauri::command]
pub fn begin_window_drag(
    app: AppHandle,
    state: State<'_, AppState>,
    origin: Option<(f64, f64)>,
) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        let Some(hwnd) = get_main_hwnd(&app) else {
            return Ok(());
        };
        let Some(rc) = win32::get_window_rect_physical(hwnd) else {
            return Ok(());
        };
        let Some((cx, cy)) = win32::get_cursor_pos_physical() else {
            return Ok(());
        };
        if core.resize.is_some() || core.morph_canvas.is_some() {
            return Ok(());
        }
        let (cx, cy) = origin
            .and_then(|(x, y)| {
                let dpi = win32::get_window_monitor(hwnd)?.work_area.dpi_scale;
                Some((
                    (rc.x + x * dpi).round() as i32,
                    (rc.y + y * dpi).round() as i32,
                ))
            })
            .unwrap_or((cx, cy));
        core.drag = Some(DragSession {
            origin_x: rc.x,
            origin_y: rc.y,
            start_cursor_x: cx,
            start_cursor_y: cy,
            win_w: rc.w,
            win_h: rc.h,
        });
    }
    let _ = (&app, &state);
    Ok(())
}

#[tauri::command]
pub fn step_window_drag(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(i32, i32), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        let Some(hwnd) = get_main_hwnd(&app) else {
            return Ok((0, 0));
        };
        let Some((cx, cy)) = win32::get_cursor_pos_physical() else {
            return Ok((0, 0));
        };
        let Some(mon) =
            win32::get_monitor_for_point(cx, cy).or_else(|| win32::get_window_monitor(hwnd))
        else {
            return Ok((0, 0));
        };
        let bounds =
            bounds_for_surface(core.engine.runtime.surface, mon.monitor_area, mon.work_area);
        let pinned = core.engine.settings.pinned;
        if let Some(ref mut d) = core.drag {
            let dx = (cx - d.start_cursor_x) as f64;
            let dy = (cy - d.start_cursor_y) as f64;
            let clamped = clamp_drag_with_absorption(
                &mut d.origin_x,
                &mut d.origin_y,
                dx,
                dy,
                d.win_w,
                d.win_h,
                bounds,
            );
            let px = clamped.x.round() as i32;
            let py = clamped.y.round() as i32;
            win32::set_window_position_physical(hwnd, px, py, pinned);
            core.capsule_overlaps_taskbar = core.engine.runtime.surface == WindowSurface::Capsule
                && win32::window_overlaps_taskbar(hwnd);
            return Ok((px, py));
        }
    }
    let _ = (&app, &state);
    Ok((0, 0))
}

#[tauri::command]
pub fn end_window_drag(app: AppHandle, state: State<'_, AppState>) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        if core.drag.take().is_some() {
            if let Some(hwnd) = get_main_hwnd(&app) {
                if let (Some(rc), Some(mon)) = (
                    win32::get_window_rect_physical(hwnd),
                    win32::get_window_monitor(hwnd),
                ) {
                    let surface = core.engine.runtime.surface;
                    let bounds = bounds_for_surface(surface, mon.monitor_area, mon.work_area);
                    let now_ms = chrono::Utc::now().timestamp_millis();
                    let pos = SavedWindowPos {
                        x: rc.x.round() as i32,
                        y: rc.y.round() as i32,
                        monitor_id: mon.monitor_id.clone(),
                        work_sig: bounds.signature(),
                        dpi_scale: mon.work_area.dpi_scale,
                        is_custom: true,
                    };
                    match surface {
                        WindowSurface::Capsule => {
                            let _ = repo::save_window_position(&core.conn, "capsule", &pos, now_ms);
                            core.anchored_capsule_rect = Some(rc);
                            core.anchored_capsule_monitor = Some(mon.monitor_id);
                            core.anchored_capsule_dpi = Some(mon.work_area.dpi_scale);
                            core.capsule_overlaps_taskbar = win32::window_overlaps_taskbar(hwnd);
                        }
                        WindowSurface::Standard => {
                            let _ =
                                repo::save_window_position(&core.conn, "standard", &pos, now_ms);
                            core.anchored_capsule_rect = None;
                            core.anchored_capsule_monitor = None;
                            core.anchored_capsule_dpi = None;
                            core.capsule_overlaps_taskbar = false;
                        }
                        WindowSurface::Rest => {
                            core.anchored_capsule_rect = None;
                            core.anchored_capsule_monitor = None;
                            core.anchored_capsule_dpi = None;
                            core.capsule_overlaps_taskbar = false;
                        }
                    }
                    if core.engine.settings.pinned {
                        win32::bring_above_taskbar(hwnd);
                    }
                }
            }
        }
    }
    let _ = (&app, &state);
    Ok(())
}

#[tauri::command]
pub fn begin_capsule_resize(
    app: AppHandle,
    state: State<'_, AppState>,
    edge: ResizeEdge,
    origin: Option<(f64, f64)>,
) -> Result<Option<ResizeCanvasDto>, AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        if core.resize.is_some()
            || core.drag.is_some()
            || core.engine.runtime.surface != WindowSurface::Capsule
            || core.morph_canvas.is_some()
        {
            return Ok(None);
        }
        let Some(hwnd) = get_main_hwnd(&app) else {
            return Ok(None);
        };
        let Some(rc) = win32::get_window_rect_physical(hwnd) else {
            return Ok(None);
        };
        let Some((cx, cy)) = win32::get_cursor_pos_physical() else {
            return Ok(None);
        };
        let Some(mon) = win32::get_window_monitor(hwnd) else {
            return Ok(None);
        };
        let bounds = bounds_for_surface(WindowSurface::Capsule, mon.monitor_area, mon.work_area);
        core.tooltip.hide();
        core.toast.hide();
        core.slip_origin = None;
        core.warning_card_origin = None;

        let dpi = mon.work_area.dpi_scale.max(0.5);
        let (cx, cy) = origin
            .map(|(x, y)| {
                (
                    (rc.x + x * dpi).round() as i32,
                    (rc.y + y * dpi).round() as i32,
                )
            })
            .unwrap_or((cx, cy));

        let max_w_phys = logical_to_physical(CAPSULE_MAX_WIDTH as f64, dpi);
        let max_h_phys = logical_to_physical(CAPSULE_MAX_HEIGHT as f64, dpi);
        let orig_l = rc.x;
        let orig_t = rc.y;
        let orig_r = rc.x + rc.w;
        let orig_b = rc.y + rc.h;

        let canvas_l = match edge {
            ResizeEdge::W | ResizeEdge::Nw | ResizeEdge::Sw => {
                (bounds.left as f64).max(orig_r - max_w_phys).min(orig_l)
            }
            _ => orig_l,
        };
        let canvas_r = match edge {
            ResizeEdge::E | ResizeEdge::Ne | ResizeEdge::Se => {
                (bounds.right as f64).min(orig_l + max_w_phys).max(orig_r)
            }
            _ => orig_r,
        };
        let canvas_t = match edge {
            ResizeEdge::N | ResizeEdge::Ne | ResizeEdge::Nw => {
                (bounds.top as f64).max(orig_b - max_h_phys).min(orig_t)
            }
            _ => orig_t,
        };
        let canvas_b = match edge {
            ResizeEdge::S | ResizeEdge::Se | ResizeEdge::Sw => {
                (bounds.bottom as f64).min(orig_t + max_h_phys).max(orig_b)
            }
            _ => orig_b,
        };
        let canvas_phys = RectF {
            x: canvas_l.floor(),
            y: canvas_t.floor(),
            w: (canvas_r - canvas_l).ceil().max(rc.w),
            h: (canvas_b - canvas_t).ceil().max(rc.h),
        };

        core.next_morph_id += 1;
        let frame_id = core.next_morph_id;
        let pinned = core.engine.settings.pinned;
        let radius = capsule_border_radius_logical(rc.h / dpi);

        if canvas_phys != rc && core.bridge.hold_frame(hwnd, rc, radius * dpi, pinned) {
            win32::clip_transition(
                hwnd,
                Some(RectF {
                    x: rc.x - canvas_phys.x,
                    y: rc.y - canvas_phys.y,
                    w: rc.w,
                    h: rc.h,
                }),
            );
            core.bridge_phase = Some((frame_id, true));
            schedule_reveal_fallback(&app, &state, frame_id, true, 300);
        }
        if canvas_phys != rc {
            win32::set_window_bounds_physical(hwnd, canvas_phys, pinned);
            win32::ensure_visible_no_activate(hwnd);
        }

        core.resize = Some(ResizeSession {
            frame_id,
            edge,
            origin: rc,
            canvas: canvas_phys,
            start_cursor_x: cx,
            start_cursor_y: cy,
            dpi_scale: dpi,
            bounds,
            monitor_id: mon.monitor_id,
        });

        Ok(Some(ResizeCanvasDto {
            frame_id,
            canvas: RectF {
                x: canvas_phys.x / dpi,
                y: canvas_phys.y / dpi,
                w: canvas_phys.w / dpi,
                h: canvas_phys.h / dpi,
            },
            origin: RectF {
                x: (rc.x - canvas_phys.x) / dpi,
                y: (rc.y - canvas_phys.y) / dpi,
                w: rc.w / dpi,
                h: rc.h / dpi,
            },
            dpi_scale: dpi,
            min_w: CAPSULE_MIN_WIDTH as f64,
            max_w: CAPSULE_MAX_WIDTH as f64,
            min_h: CAPSULE_MIN_HEIGHT as f64,
            max_h: CAPSULE_MAX_HEIGHT as f64,
        }))
    }
    #[cfg(not(windows))]
    {
        let _ = (&app, &state, edge, origin);
        Ok(None)
    }
}

#[tauri::command]
pub fn step_capsule_resize(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ResizeStepDto, AppError> {
    #[cfg(windows)]
    {
        let core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        let Some(hwnd) = get_main_hwnd(&app) else {
            let (w, h) = core.engine.settings.effective_capsule_logical_size();
            return Ok(ResizeStepDto {
                width: w.round() as i32,
                height: h.round() as i32,
            });
        };
        let Some((cx, cy)) = win32::get_cursor_pos_physical() else {
            let (w, h) = core.engine.settings.effective_capsule_logical_size();
            return Ok(ResizeStepDto {
                width: w.round() as i32,
                height: h.round() as i32,
            });
        };
        if let Some(ref rs) = core.resize {
            let dpi = rs.dpi_scale.max(0.5);
            let min_w = logical_to_physical(CAPSULE_MIN_WIDTH as f64, dpi);
            let max_w = logical_to_physical(CAPSULE_MAX_WIDTH as f64, dpi);
            let min_h = logical_to_physical(CAPSULE_MIN_HEIGHT as f64, dpi);
            let max_h = logical_to_physical(CAPSULE_MAX_HEIGHT as f64, dpi);
            let next = compute_resized_capsule_rect(
                rs.origin,
                rs.edge,
                (cx - rs.start_cursor_x) as f64,
                (cy - rs.start_cursor_y) as f64,
                min_w,
                max_w,
                min_h,
                max_h,
                rs.bounds,
            );
            win32::set_window_bounds_physical(hwnd, next, core.engine.settings.pinned);
            let lw = (next.w / dpi)
                .round()
                .clamp(CAPSULE_MIN_WIDTH as f64, CAPSULE_MAX_WIDTH as f64)
                as i32;
            let lh = (next.h / dpi)
                .round()
                .clamp(CAPSULE_MIN_HEIGHT as f64, CAPSULE_MAX_HEIGHT as f64)
                as i32;
            return Ok(ResizeStepDto {
                width: lw,
                height: lh,
            });
        }
        let (w, h) = core.engine.settings.effective_capsule_logical_size();
        Ok(ResizeStepDto {
            width: w.round() as i32,
            height: h.round() as i32,
        })
    }
    #[cfg(not(windows))]
    {
        let core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        let (w, h) = core.engine.settings.effective_capsule_logical_size();
        let _ = &app;
        Ok(ResizeStepDto {
            width: w.round() as i32,
            height: h.round() as i32,
        })
    }
}

#[tauri::command]
pub fn end_capsule_resize(
    app: AppHandle,
    state: State<'_, AppState>,
    final_rect: Option<RectF>,
) -> Result<BootstrapStateDto, AppError> {
    let mut core = state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?;
    #[cfg(windows)]
    if let Some(rs) = core.resize.take() {
        reveal_frame(&app, &mut core, rs.frame_id, true);
        if let Some(hwnd) = get_main_hwnd(&app) {
            let dpi = rs.dpi_scale.max(0.5);
            let min_w = logical_to_physical(CAPSULE_MIN_WIDTH as f64, dpi);
            let max_w = logical_to_physical(CAPSULE_MAX_WIDTH as f64, dpi);
            let min_h = logical_to_physical(CAPSULE_MIN_HEIGHT as f64, dpi);
            let max_h = logical_to_physical(CAPSULE_MAX_HEIGHT as f64, dpi);

            let desired = if let Some(rel) = final_rect {
                let w = (rel.w * dpi).clamp(min_w, max_w).round();
                let h = (rel.h * dpi).clamp(min_h, max_h).round();
                clamp_rect(
                    RectF {
                        x: (rs.canvas.x + rel.x * dpi).round(),
                        y: (rs.canvas.y + rel.y * dpi).round(),
                        w,
                        h,
                    },
                    rs.bounds,
                )
            } else {
                win32::get_window_rect_physical(hwnd).unwrap_or(rs.origin)
            };

            let lw = (desired.w / dpi)
                .round()
                .clamp(CAPSULE_MIN_WIDTH as f64, CAPSULE_MAX_WIDTH as f64)
                as i32;
            let lh = (desired.h / dpi)
                .round()
                .clamp(CAPSULE_MIN_HEIGHT as f64, CAPSULE_MAX_HEIGHT as f64)
                as i32;
            let now_ms = chrono::Utc::now().timestamp_millis();
            let pos = SavedWindowPos {
                x: desired.x.round() as i32,
                y: desired.y.round() as i32,
                monitor_id: rs.monitor_id.clone(),
                work_sig: rs.bounds.signature(),
                dpi_scale: dpi,
                is_custom: true,
            };
            // A resize commits size and position together. The native window is
            // still the temporary canvas until both settings are durable.
            let shared = &mut *core;
            if let Err(err) = shared.engine.transaction(&shared.conn, |engine, conn| {
                engine.settings.capsule_width = lw;
                engine.settings.capsule_height = lh;
                engine.settings.capsule_custom_size = true;
                repo::save_settings(conn, &engine.settings, now_ms)?;
                repo::save_window_position(conn, "capsule", &pos, now_ms)
            }) {
                win32::set_window_bounds_physical(hwnd, rs.origin, shared.engine.settings.pinned);
                return Err(err);
            }
            let pinned = core.engine.settings.pinned;
            let radius = capsule_border_radius_logical(desired.h / dpi);
            if win32::get_window_rect_physical(hwnd) != Some(desired) {
                if core.engine.runtime.capsule_visible
                    && core.bridge.hold_frame(hwnd, desired, radius * dpi, pinned)
                {
                    core.bridge_phase = Some((rs.frame_id, false));
                    schedule_reveal_fallback(&app, &state, rs.frame_id, false, 300);
                } else {
                    core.bridge.hide();
                }
                win32::set_window_bounds_physical(hwnd, desired, pinned);
            }

            core.anchored_capsule_rect = Some(desired);
            core.anchored_capsule_monitor = Some(rs.monitor_id);
            core.anchored_capsule_dpi = Some(dpi);
            core.capsule_overlaps_taskbar = win32::window_overlaps_taskbar(hwnd);

            if core.engine.settings.pinned {
                win32::bring_above_taskbar(hwnd);
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (&app, final_rect);
        core.resize = None;
    }
    build_bootstrap_dto(&core, false)
}

#[tauri::command]
pub fn set_pause_warning_card_bounds(
    app: AppHandle,
    state: State<'_, AppState>,
    open: bool,
    keep_visible: bool,
) -> Result<bool, AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        if !open {
            if let Some((origin, was_visible)) = core.warning_card_origin.take() {
                if keep_visible && !was_visible {
                    core.engine.runtime.capsule_visible = true;
                    let shared = &mut *core;
                    if let Err(err) = shared.engine.checkpoint(&shared.conn) {
                        error!(error = %err, "Warning card checkpoint failed");
                    }
                }
                if let Some(hwnd) = get_main_hwnd(&app) {
                    win32::set_window_bounds_physical(hwnd, origin, core.engine.settings.pinned);
                    if !was_visible && !keep_visible {
                        core.capsule_overlaps_taskbar = false;
                        core.tooltip.hide();
                        core.toast.hide();
                        win32::hide_window_native(hwnd);
                    } else {
                        win32::show_window_no_activate(hwnd, core.engine.settings.pinned);
                        core.capsule_overlaps_taskbar = core.engine.runtime.surface
                            == WindowSurface::Capsule
                            && win32::window_overlaps_taskbar(hwnd);
                        ensure_window_above_taskbar(hwnd, &core);
                    }
                }
            }
            return Ok(false);
        }

        if core.tour_stage.is_some()
            || core.morph_canvas.is_some()
            || core.drag.is_some()
            || core.resize.is_some()
            || core.slip_origin.is_some()
            || core.engine.runtime.state != PomodoroPhase::Paused
            || core.engine.runtime.surface != WindowSurface::Capsule
        {
            return Ok(false);
        }

        if let Some(hwnd) = get_main_hwnd(&app) {
            let was_visible = core.engine.runtime.capsule_visible;
            let base = if let Some((orig, _)) = core.warning_card_origin {
                orig
            } else if was_visible {
                match win32::get_window_rect_physical(hwnd) {
                    Some(r) => r,
                    None => return Ok(false),
                }
            } else {
                match target_native_rect(hwnd, &core, WindowSurface::Capsule) {
                    Some(r) => r,
                    None => return Ok(false),
                }
            };
            let cx = (base.x + base.w / 2.0).round() as i32;
            let cy = (base.y + base.h / 2.0).round() as i32;
            let Some(mon) =
                win32::get_monitor_for_point(cx, cy).or_else(|| win32::get_window_monitor(hwnd))
            else {
                return Ok(false);
            };
            let dpi = mon.work_area.dpi_scale;
            let pw = logical_to_physical(340.0, dpi);
            let ph = logical_to_physical(168.0, dpi);
            let target = compute_adaptive_target(base, pw, ph, mon.work_area).rect;
            if core.warning_card_origin.is_none() {
                core.warning_card_origin = Some((base, was_visible));
            }
            core.tooltip.hide();
            core.toast.hide();
            win32::set_window_bounds_physical(hwnd, target, core.engine.settings.pinned);
            win32::show_window_no_activate(hwnd, core.engine.settings.pinned);
            return Ok(!was_visible);
        }
    }
    let _ = (&app, &state, open, keep_visible);
    Ok(false)
}

#[tauri::command]
pub fn expand_slip_bounds(
    app: AppHandle,
    state: State<'_, AppState>,
    open: bool,
) -> Result<bool, AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        if !open {
            if let Some(origin) = core.slip_origin.take() {
                if let Some(hwnd) = get_main_hwnd(&app) {
                    win32::set_window_bounds_physical(hwnd, origin, core.engine.settings.pinned);
                }
            }
            sync_native_window_bounds(&app, &mut core);
            return Ok(false);
        }
        if let Some(hwnd) = get_main_hwnd(&app) {
            if let (Some(rc), Some(mon)) = (
                win32::get_window_rect_physical(hwnd),
                win32::get_window_monitor(hwnd),
            ) {
                let bounds = bounds_for_surface(
                    core.engine.runtime.surface,
                    mon.monitor_area,
                    mon.work_area,
                );
                let extra = logical_to_physical(48.0, bounds.dpi_scale);
                let rc = core.slip_origin.unwrap_or(rc);
                core.slip_origin = Some(rc);
                let below = bounds.bottom as f64 - rc.y - rc.h;
                let above = rc.y - bounds.top as f64;
                let open_up = below < extra && above > below;
                let next = clamp_rect(
                    RectF {
                        x: rc.x,
                        y: if open_up { rc.y - extra } else { rc.y },
                        w: rc.w,
                        h: rc.h + extra,
                    },
                    bounds,
                );
                win32::set_window_bounds_physical(hwnd, next, core.engine.settings.pinned);
                return Ok(open_up);
            }
        }
    }
    let _ = (&app, &state, open);
    Ok(false)
}

#[tauri::command]
pub fn show_aux_tooltip(
    app: AppHandle,
    state: State<'_, AppState>,
    text: String,
    anchor_rect: RectF,
) -> Result<(), AppError> {
    show_auxiliary(&app, &state, &text, Some(anchor_rect))
}

#[tauri::command]
pub fn show_aux_toast(
    app: AppHandle,
    state: State<'_, AppState>,
    message: String,
) -> Result<(), AppError> {
    show_auxiliary(&app, &state, &message, None)
}

fn show_auxiliary(
    app: &AppHandle,
    state: &AppState,
    text: &str,
    anchor: Option<RectF>,
) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        if core.tour_stage.is_some() || !core.engine.runtime.capsule_visible || core.morph_canvas.is_some() {
            return Ok(());
        }
        let hwnd =
            get_main_hwnd(app).ok_or_else(|| AppError::Window("main window unavailable".into()))?;
        let owner = win32::get_window_rect_physical(hwnd)
            .ok_or_else(|| AppError::Window("bounds unavailable".into()))?;
        let work = win32::get_window_monitor(hwnd)
            .ok_or_else(|| AppError::Window("monitor unavailable".into()))?
            .work_area;
        let dpi = work.dpi_scale;
        let text: String = text.chars().take(160).collect();
        let width = text
            .chars()
            .map(|c| if c.is_ascii() { 6.5 } else { 12.0 })
            .sum::<f64>()
            + 28.0;
        let w = logical_to_physical(width.min(344.0), dpi);
        let h = logical_to_physical(32.0, dpi);
        let is_tooltip = anchor.is_some();
        let anchor = anchor
            .map(|r| RectF {
                x: owner.x + r.x * dpi,
                y: owner.y + r.y * dpi,
                w: r.w * dpi,
                h: r.h * dpi,
            })
            .unwrap_or(owner);
        let gap = logical_to_physical(10.0, dpi);
        let y = if anchor.y - h - gap >= work.top as f64 {
            anchor.y - h - gap
        } else {
            anchor.y + anchor.h + gap
        };
        let rect = clamp_rect(
            RectF {
                x: anchor.x + (anchor.w - w) / 2.0,
                y,
                w,
                h,
            },
            work,
        );
        let dark = core.engine.settings.theme == "night";
        if is_tooltip {
            core.tooltip.show(hwnd, rect, &text, dpi, dark)?;
        } else {
            core.toast.show(hwnd, rect, &text, dpi, dark)?;
        }
    }
    let _ = (app, state, text, anchor);
    Ok(())
}

#[tauri::command]
pub fn hide_aux_tooltip(state: State<'_, AppState>) -> Result<(), AppError> {
    #[cfg(windows)]
    state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?
        .tooltip
        .hide();
    Ok(())
}

#[tauri::command]
pub fn hide_aux_toast(state: State<'_, AppState>) -> Result<(), AppError> {
    #[cfg(windows)]
    state
        .core
        .lock()
        .map_err(|_| AppError::Internal("lock".into()))?
        .toast
        .hide();
    Ok(())
}

#[tauri::command]
pub fn show_capsule_context_menu(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let (phase, surface, strict, show_time, theme, effective_hotkey) = {
        let core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        (
            core.engine.runtime.state,
            core.engine.runtime.surface,
            core.engine.settings.strict_mode,
            core.engine.settings.capsule_show_time,
            core.engine.settings.theme.clone(),
            core.effective_hotkey.clone(),
        )
    };

    let Some(win) = app.get_webview_window("main") else {
        return Ok(());
    };

    let mut items: Vec<Box<dyn tauri::menu::IsMenuItem<tauri::Wry>>> = Vec::new();
    match phase {
        PomodoroPhase::Idle => {
            items.push(Box::new(
                MenuItem::with_id(&app, "ctx_start", "开始专注 (Space)", true, None::<&str>)
                    .map_err(|e| AppError::Window(e.to_string()))?,
            ));
        }
        PomodoroPhase::Paused => {
            items.push(Box::new(
                MenuItem::with_id(&app, "ctx_resume", "继续专注 (Space)", true, None::<&str>)
                    .map_err(|e| AppError::Window(e.to_string()))?,
            ));
        }
        PomodoroPhase::Focusing => {
            if !strict {
                items.push(Box::new(
                    MenuItem::with_id(&app, "ctx_pause", "暂停专注 (Space)", true, None::<&str>)
                        .map_err(|e| AppError::Window(e.to_string()))?,
                ));
            }
            items.push(Box::new(
                MenuItem::with_id(&app, "ctx_finish", "完成当前专注", true, None::<&str>)
                    .map_err(|e| AppError::Window(e.to_string()))?,
            ));
        }
        PomodoroPhase::Overlearning => {
            items.push(Box::new(
                MenuItem::with_id(
                    &app,
                    "ctx_finish_overlearning",
                    "结束复盘",
                    true,
                    None::<&str>,
                )
                .map_err(|e| AppError::Window(e.to_string()))?,
            ));
        }
        _ => {}
    }

    items.push(Box::new(
        PredefinedMenuItem::separator(&app).map_err(|e| AppError::Window(e.to_string()))?,
    ));
    if surface == WindowSurface::Capsule {
        items.push(Box::new(
            MenuItem::with_id(&app, "ctx_expand", "展开主界面", true, None::<&str>)
                .map_err(|e| AppError::Window(e.to_string()))?,
        ));
    } else {
        items.push(Box::new(
            MenuItem::with_id(&app, "ctx_capsule", "收束为胶囊", true, None::<&str>)
                .map_err(|e| AppError::Window(e.to_string()))?,
        ));
    }
    items.push(Box::new(
        MenuItem::with_id(
            &app,
            "ctx_hide",
            format!("隐藏至托盘 ({effective_hotkey})"),
            true,
            None::<&str>,
        )
        .map_err(|e| AppError::Window(e.to_string()))?,
    ));
    items.push(Box::new(
        PredefinedMenuItem::separator(&app).map_err(|e| AppError::Window(e.to_string()))?,
    ));
    items.push(Box::new(
        MenuItem::with_id(
            &app,
            "ctx_toggle_time",
            if show_time {
                "隐藏胶囊倒计时"
            } else {
                "显示胶囊倒计时"
            },
            true,
            None::<&str>,
        )
        .map_err(|e| AppError::Window(e.to_string()))?,
    ));
    items.push(Box::new(
        MenuItem::with_id(
            &app,
            "ctx_toggle_theme",
            if theme == "day" {
                "切换夜墨主题"
            } else {
                "切换晨纸主题"
            },
            true,
            None::<&str>,
        )
        .map_err(|e| AppError::Window(e.to_string()))?,
    ));

    let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
        items.iter().map(|b| b.as_ref()).collect();
    let menu = Menu::with_items(&app, &refs).map_err(|e| AppError::Window(e.to_string()))?;
    win.popup_menu(&menu)
        .map_err(|e| AppError::Window(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub fn log_frontend_error(source: String, message: String, stack: Option<String>) {
    error!(
        target: "floattodo::frontend",
        source = %source,
        message = %message,
        stack = %stack.unwrap_or_default(),
        "Unhandled frontend exception"
    );
}

#[tauri::command]
pub fn enter_tour_stage(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<TourStageBoundsDto, AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        core.tooltip.hide();
        core.toast.hide();
        core.bridge.hide();
        core.bridge_phase = None;
        core.morph_canvas = None;
        core.drag = None;
        core.resize = None;
        core.slip_origin = None;
        core.warning_card_origin = None;

        let hwnd = get_main_hwnd(&app)
            .ok_or_else(|| AppError::Window("main window unavailable".into()))?;
        let origin_rect = core
            .tour_stage
            .map(|b| b.origin_rect)
            .or_else(|| win32::get_window_rect_physical(hwnd))
            .ok_or_else(|| AppError::Window("window bounds unavailable".into()))?;
        let mon = win32::get_window_monitor(hwnd)
            .ok_or_else(|| AppError::Window("monitor unavailable".into()))?;
        let work = mon.work_area;
        let dpi = work.dpi_scale.max(0.5);

        core.next_morph_id += 1;
        let frame_id = core.next_morph_id;
        core.tour_stage = Some(TourStageBackup {
            frame_id,
            origin_rect,
            was_visible: core.engine.runtime.capsule_visible,
        });

        let work_rect = RectF {
            x: work.left as f64,
            y: work.top as f64,
            w: (work.right - work.left).max(376) as f64,
            h: (work.bottom - work.top).max(450) as f64,
        };
        // Keep the settings card at its screen coordinates until WebView2 has
        // painted the work-area-sized guide, just like a normal surface change.
        if core.bridge.hold_frame(hwnd, origin_rect, 22.0 * dpi, true) {
            win32::clip_transition(hwnd, Some(RectF {
                x: origin_rect.x - work_rect.x,
                y: origin_rect.y - work_rect.y,
                ..origin_rect
            }));
            core.bridge_phase = Some((frame_id, true));
            schedule_reveal_fallback(&app, &state, frame_id, true, 600);
        } else {
            win32::clip_transition(hwnd, None);
        }
        win32::set_window_bounds_physical(hwnd, work_rect, true);
        win32::ensure_visible_no_activate(hwnd);

        Ok(TourStageBoundsDto {
            frame_id,
            app_x: ((origin_rect.x - work_rect.x) / dpi).max(0.0),
            app_y: ((origin_rect.y - work_rect.y) / dpi).max(0.0),
            stage_w: work_rect.w / dpi,
            stage_h: work_rect.h / dpi,
        })
    }
    #[cfg(not(windows))]
    {
        let _ = (&app, &state);
        Ok(TourStageBoundsDto {
            frame_id: 0,
            app_x: 120.0,
            app_y: 80.0,
            stage_w: 1280.0,
            stage_h: 800.0,
        })
    }
}

#[tauri::command]
pub fn exit_tour_stage(app: AppHandle, state: State<'_, AppState>) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        core.tooltip.hide();
        core.toast.hide();
        core.bridge.hide();
        core.bridge_phase = None;
        core.morph_canvas = None;
        let backup = core.tour_stage.take();
        if let Some(hwnd) = get_main_hwnd(&app) {
            win32::clip_transition(hwnd, None);
            if let Some(b) = backup {
                // A real timer can finish while the guide is open. Only restore
                // the captured bounds if the original settings window still applies.
                if core.engine.runtime.surface != WindowSurface::Standard
                    || core.engine.runtime.capsule_visible != b.was_visible
                {
                    core.native_surface = None;
                    sync_native_window_bounds(&app, &mut core);
                    return Ok(());
                }
                let dpi = win32::get_window_monitor(hwnd)
                    .map(|m| m.work_area.dpi_scale)
                    .unwrap_or(1.0);
                let pinned = core.engine.settings.pinned;
                if b.was_visible
                    && core.bridge.hold_frame(
                        hwnd,
                        b.origin_rect,
                        22.0 * dpi,
                        pinned,
                    )
                {
                    core.bridge_phase = Some((b.frame_id, false));
                    schedule_reveal_fallback(&app, &state, b.frame_id, false, 600);
                }
                win32::set_window_bounds_physical(hwnd, b.origin_rect, core.engine.settings.pinned);
                if b.was_visible {
                    win32::ensure_visible_no_activate(hwnd);
                } else {
                    win32::hide_window_native(hwnd);
                }
                // Resolving a saved/default position again here shifts the card.
                core.native_surface = Some(WindowSurface::Standard);
                return Ok(());
            }
        }
        core.native_surface = None;
        sync_native_window_bounds(&app, &mut core);
    }
    let _ = (&app, &state);
    Ok(())
}

pub fn toggle_window_visibility_native(app: &AppHandle) {
    let state = app.state::<AppState>();
    #[cfg(windows)]
    {
        if let Ok(guard) = state.core.lock() {
            if guard.tour_stage.is_some() {
                drop(guard);
                let _ = app.emit("tour:toggle-visible", ());
                return;
            }
        }
    }
    let snap = if let Ok(mut guard) = state.core.lock() {
        let core = &mut *guard;
        #[cfg(windows)]
        {
            core.slip_origin = None;
            core.warning_card_origin = None;
        }
        core.engine.sync_monotonic();
        core.engine.runtime.capsule_visible = !core.engine.runtime.capsule_visible;
        if let Err(err) = core.engine.checkpoint(&core.conn) {
            error!(error = %err, "Window visibility checkpoint failed");
        }
        sync_native_window_bounds(app, core);
        build_bootstrap_dto(core, false).ok()
    } else {
        None
    };
    if let Some(dto) = snap {
        let _ = app.emit("state:snapshot", &dto);
    }
}

pub fn show_window_native(app: &AppHandle) {
    let state = app.state::<AppState>();
    #[cfg(windows)]
    {
        if let Ok(guard) = state.core.lock() {
            if guard.tour_stage.is_some() {
                drop(guard);
                let _ = app.emit("tour:show-window", ());
                return;
            }
        }
    }
    let snap = if let Ok(mut guard) = state.core.lock() {
        let core = &mut *guard;
        #[cfg(windows)]
        {
            core.slip_origin = None;
            core.warning_card_origin = None;
        }
        core.engine.sync_monotonic();
        core.engine.runtime.capsule_visible = true;
        if let Err(err) = core.engine.checkpoint(&core.conn) {
            error!(error = %err, "Window visibility checkpoint failed");
        }
        sync_native_window_bounds(app, core);
        build_bootstrap_dto(core, false).ok()
    } else {
        None
    };
    if let Some(dto) = snap {
        let _ = app.emit("state:snapshot", &dto);
    }
}

pub fn handle_tray_action(app: &AppHandle, action: &str) {
    let state = app.state::<AppState>();
    let result = (|| -> Result<BootstrapStateDto, AppError> {
        let mut core = state
            .core
            .lock()
            .map_err(|_| AppError::Internal("lock".into()))?;
        #[cfg(windows)]
        if core.tour_stage.is_some() {
            return Err(AppError::InvalidState(
                "新手引导进行中，请先完成或退出引导".into(),
            ));
        }
        #[cfg(windows)]
        {
            core.slip_origin = None;
            core.warning_card_origin = None;
        }
        match action {
            "tray_toggle_pause" => match core.engine.runtime.state {
                PomodoroPhase::Idle => {
                    let core = &mut *core;
                    core.engine.start_focus(&core.conn, None)?;
                }
                PomodoroPhase::Paused => {
                    let core = &mut *core;
                    core.engine.resume_focus(&core.conn)?;
                }
                PomodoroPhase::Focusing => {
                    let core = &mut *core;
                    core.engine.pause_focus(&core.conn)?;
                }
                PomodoroPhase::Overlearning => {
                    return Err(AppError::InvalidState(
                        "复盘收尾阶段不可暂停，可直接结束复盘".into(),
                    ));
                }
                _ => {}
            },
            "tray_skip_break" => {
                if matches!(
                    core.engine.runtime.state,
                    PomodoroPhase::ShortBreak | PomodoroPhase::LongBreak | PomodoroPhase::BreakDone
                ) {
                    let core = &mut *core;
                    let pre = core.engine.runtime.pre_break_surface;
                    core.engine.exit_break(&core.conn, true)?;
                    if pre != floattodo_core::domain::models::PreBreakSurface::Standard {
                        core.engine.runtime.surface = WindowSurface::Capsule;
                        core.engine.runtime.capsule_visible =
                            pre != floattodo_core::domain::models::PreBreakSurface::Hidden;
                        repo::save_runtime_state(&core.conn, &core.engine.runtime)?;
                    }
                }
            }
            "tray_toggle_pin" => {
                core.engine.settings.pinned = !core.engine.settings.pinned;
                repo::save_settings(
                    &core.conn,
                    &core.engine.settings,
                    chrono::Utc::now().timestamp_millis(),
                )?;
            }
            _ => return Err(AppError::Validation("unknown tray action".into())),
        }
        sync_native_window_bounds(app, &mut core);
        build_bootstrap_dto(&core, false)
    })();
    match result {
        Ok(snapshot) => {
            let _ = app.emit("state:snapshot", snapshot);
        }
        Err(err) => {
            error!(%err, "Native tray action failed");
            let _ = app.emit(
                "system:toast",
                serde_json::json!({"message":err.to_string()}),
            );
        }
    }
}

pub fn checkpoint_before_exit(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else { return };
    if let Ok(mut guard) = state.core.lock() {
        let core = &mut *guard;
        match core.engine.checkpoint(&core.conn) {
            Ok(()) => info!("Flushed SQLite runtime checkpoint before exit"),
            Err(err) => error!(error = %err, "Exit checkpoint failed"),
        }
    };
}

pub fn handle_context_menu_id(app: &AppHandle, id: &str) {
    let _ = app.emit("ctx:action", id);
    info!(menu_id = id, "Dispatched native context menu action");
}
