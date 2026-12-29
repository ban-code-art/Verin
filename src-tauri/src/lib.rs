pub mod commands;
pub mod system;
mod updates;
pub mod window;

use std::sync::{Arc, Mutex};

use floattodo_core::infra::{logging, paths::AppPaths};
use tauri::Manager;
use tracing::info;

use commands::AppState;

pub fn run() {
    let paths = AppPaths::resolve_from_env_and_args()
        .expect("failed to resolve application data directories");
    let _log_guard = logging::init(&paths.logs_dir);
    logging::install_panic_hook();

    info!(
        version = env!("CARGO_PKG_VERSION"),
        data_dir = %paths.data_dir.display(),
        "Starting Verin desktop core"
    );

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if app.try_state::<AppState>().is_some() {
                system::tray::focus_existing_main_window(app);
            }
        }))
        // Recover exactly once, after acquiring the instance lock and before WebView IPC.
        .plugin(
            tauri::plugin::Builder::<_>::new("verin-storage")
                .setup(move |app, _| {
                    let shared = commands::init_shared_core(paths)?;
                    app.manage(AppState {
                        core: Arc::new(Mutex::new(shared)),
                    });
                    Ok(())
                })
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id.starts_with("ctx_") {
                commands::handle_context_menu_id(app, id);
            }
        })
        .on_window_event(|win, event| {
            if matches!(
                event,
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
            ) {
                commands::checkpoint_before_exit(win.app_handle());
            }
        })
        .setup(move |app| {
            let core_arc = app.state::<AppState>().core.clone();
            let handle = app.handle().clone();
            let _ = system::tray::setup_tray(&handle);

            commands::install_native_system_hooks(handle.clone(), core_arc.clone());
            if let Ok(mut core) = core_arc.lock() {
                let reg = system::hotkey::register_toggle_hotkey(
                    &handle,
                    &core.engine.settings.global_hotkey,
                );
                core.effective_hotkey = reg.effective;
                commands::sync_native_window_bounds(&handle, &mut core);
            }

            commands::spawn_background_timer(handle, core_arc.clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates::open_repository,
            updates::check_update,
            updates::install_update,
            commands::get_bootstrap_state,
            commands::start_focus,
            commands::pause_focus,
            commands::resume_focus,
            commands::adjust_active_focus,
            commands::request_finish_focus,
            commands::confirm_finish_focus,
            commands::finish_overlearning,
            commands::abort_focus,
            commands::complete_current_task_quick,
            commands::undo_quick_complete,
            commands::reset_active_round,
            commands::extend_break,
            commands::skip_break,
            commands::start_next_from_break_done,
            commands::create_task,
            commands::update_task,
            commands::toggle_task_done,
            commands::toggle_substep,
            commands::delete_task,
            commands::select_current_task,
            commands::add_later_item,
            commands::promote_later_to_task,
            commands::delete_later_item,
            commands::create_manual_session,
            commands::update_session_note,
            commands::delete_session,
            commands::restore_deleted_session,
            commands::get_stats_summary,
            commands::query_focus_sessions,
            commands::update_settings,
            commands::reset_window_positions,
            commands::reset_capsule_size,
            commands::open_data_dir,
            commands::set_surface,
            commands::prepare_morph_canvas,
            commands::present_morph_canvas,
            commands::reveal_morph_frame,
            commands::commit_morph_canvas,
            commands::sync_standard_height,
            commands::hide_window,
            commands::show_window,
            commands::begin_window_drag,
            commands::step_window_drag,
            commands::end_window_drag,
            commands::begin_capsule_resize,
            commands::step_capsule_resize,
            commands::end_capsule_resize,
            commands::expand_slip_bounds,
            commands::set_pause_warning_card_bounds,
            commands::show_aux_tooltip,
            commands::hide_aux_tooltip,
            commands::show_aux_toast,
            commands::hide_aux_toast,
            commands::show_capsule_context_menu,
            commands::enter_tour_stage,
            commands::exit_tour_stage,
            commands::log_frontend_error,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Verin application");
}
