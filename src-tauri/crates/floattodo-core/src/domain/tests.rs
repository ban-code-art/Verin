#[cfg(test)]
#[allow(clippy::module_inception)]
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;

    use crate::domain::clock::MockClock;
    use crate::domain::models::{
        AppSettings, BreakKind, FinishRequestOutcome, PomodoroPhase, RuntimeSnapshot,
    };
    use crate::domain::pomodoro::{FinishChoice, PomodoroEngine, TickEffect};
    use crate::infra::paths::AppPaths;
    use crate::storage::{db, repo};

    static COUNTER: AtomicU64 = AtomicU64::new(1);

    fn setup_engine(settings: AppSettings) -> (AppPaths, rusqlite::Connection, Arc<MockClock>, PomodoroEngine) {
        let id = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "floattodo_pomo_test_{}_{}",
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        let paths = AppPaths::from_base_dir(dir).expect("paths");
        let (conn, _) = db::open_and_initialize(&paths).expect("db");
        let now_ms = 1_760_000_000_000i64;
        let clock = Arc::new(MockClock::new(now_ms));
        let rt = RuntimeSnapshot::idle(now_ms, settings.focus_min);
        let engine = PomodoroEngine::new(settings, rt, clock.clone());
        (paths, conn, clock, engine)
    }

    #[test]
    fn checkpoints_persist_pause_without_editing_tasks() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let task = repo::create_task(&conn, "A", "", &[], 100).unwrap();
        eng.select_current_task(&conn, Some(task.id)).unwrap();
        conn.execute_batch("CREATE TEMP TABLE writes(tid INTEGER);
            CREATE TEMP TRIGGER track AFTER UPDATE ON tasks BEGIN
            INSERT INTO writes VALUES(new.id); END;").unwrap();
        eng.checkpoint(&conn).unwrap();
        eng.checkpoint(&conn).unwrap();
        eng.start_focus(&conn, None).unwrap();
        clock.advance_secs(5);
        eng.checkpoint(&conn).unwrap();
        eng.pause_focus(&conn).unwrap();
        let writes = || conn.query_row("SELECT COUNT(*) FROM writes", [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(writes(), 0);
        clock.advance_secs(5);
        eng.checkpoint(&conn).unwrap();
        eng.checkpoint(&conn).unwrap();
        assert_eq!(writes(), 1);
        let saved = repo::get_task_by_id(&conn, task.id).unwrap().unwrap();
        assert_eq!(saved.updated_at, task.updated_at);
        assert_eq!(saved.paused_sec, 5.0);
        drop(conn);
        let _ = fs::remove_dir_all(paths.data_dir);
    }

    #[test]
    fn monotonic_clock_ignores_os_time_jumps_and_reconciles_sleep() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        eng.start_focus(&conn, None).expect("start");

        // Advance 100s normally, then jump OS wall clock backwards by 1 hour!
        clock.advance_secs(100);
        clock.jump_wall_secs(-3600);
        assert_eq!(eng.tick(&conn).unwrap(), TickEffect::None);
        assert!((eng.runtime.confirmed_sec - 100.0).abs() < 0.01);

        // Checkpoint, then simulate OS sleep for 600s -> resume reconciles 600s!
        clock.jump_wall_secs(3600); // restore wall clock
        eng.checkpoint(&conn).expect("checkpoint");
        clock.simulate_sleep_secs(600);
        assert_eq!(eng.on_system_resume(&conn).unwrap(), TickEffect::None);
        assert!((eng.runtime.confirmed_sec - 700.0).abs() < 0.5);

        // Simulate sleep crossing remaining 800s -> settles completion into ShortBreak!
        eng.checkpoint(&conn).expect("checkpoint");
        clock.simulate_sleep_secs(900);
        let eff = eng.on_system_resume(&conn).expect("resume complete");
        assert!(matches!(
            eff,
            TickEffect::FocusCompleted {
                break_kind: BreakKind::Short,
                ..
            }
        ));
        assert_eq!(eng.runtime.state, PomodoroPhase::ShortBreak);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn short_break_preserves_cycle_and_long_break_resets_cycle() {
        let settings = AppSettings {
            cycles_per_long: 2,
            ..AppSettings::default()
        };
        let (paths, conn, clock, mut eng) = setup_engine(settings);

        // Round 1 -> ShortBreak (cycle_index = 1)
        eng.start_focus(&conn, None).unwrap();
        clock.advance_secs(1500);
        let eff1 = eng.tick(&conn).unwrap();
        assert!(matches!(
            eff1,
            TickEffect::FocusCompleted {
                break_kind: BreakKind::Short,
                ..
            }
        ));
        assert_eq!(eng.runtime.cycle_index, 1);

        // Complete ShortBreak -> BreakDone -> start next focus MUST keep cycle_index == 1!
        clock.advance_secs(300);
        eng.tick(&conn).unwrap();
        assert_eq!(eng.runtime.state, PomodoroPhase::BreakDone);
        eng.exit_break(&conn, true).unwrap();
        assert_eq!(eng.runtime.cycle_index, 1);

        // Round 2 -> LongBreak (cycle_index = 2)
        clock.advance_secs(1500);
        let eff2 = eng.tick(&conn).unwrap();
        assert!(matches!(
            eff2,
            TickEffect::FocusCompleted {
                break_kind: BreakKind::Long,
                ..
            }
        ));
        assert_eq!(eng.runtime.cycle_index, 2);

        // Skip LongBreak -> cycle_index MUST reset to 0!
        eng.exit_break(&conn, false).unwrap();
        assert_eq!(eng.runtime.cycle_index, 0);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn hidden_standard_focus_returns_to_hidden_capsule_after_break() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        eng.start_focus(&conn, None).unwrap();
        eng.runtime.surface = crate::domain::models::WindowSurface::Standard;
        eng.runtime.capsule_visible = false;
        clock.advance_secs(1500);
        assert!(matches!(eng.tick(&conn).unwrap(), TickEffect::FocusCompleted {
            pre_break_surface: crate::domain::models::PreBreakSurface::Hidden, ..
        }));
        assert!(eng.runtime.capsule_visible);
        assert_eq!(eng.runtime.state, PomodoroPhase::ShortBreak);
        clock.advance_secs(300);
        eng.tick(&conn).unwrap();
        assert_eq!(eng.runtime.state, PomodoroPhase::Idle);
        assert_eq!(eng.runtime.surface, crate::domain::models::WindowSurface::Capsule);
        assert!(!eng.runtime.capsule_visible);
        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn mid_focus_adjustment_strict_mode_overlearning_and_break_cap() {
        let settings = AppSettings {
            strict_mode: true,
            ..AppSettings::default()
        };
        let (paths, conn, clock, mut eng) = setup_engine(settings);

        eng.start_focus(&conn, None).unwrap();
        // Strict mode forbids pausing
        assert!(eng.pause_focus(&conn).is_err());

        // Mid-focus +5m extends active session without changing default focus_min (25)
        clock.advance_secs(360); // 6 min elapsed
        let next_m = eng.adjust_active_focus(&conn, 5).unwrap();
        assert_eq!(next_m, 30);
        assert_eq!(eng.runtime.target_sec, 1800);
        assert_eq!(eng.settings.focus_min, 25);

        // Request finish at 6 min -> ConfirmRequired
        let req = eng.request_finish_focus(&conn).unwrap();
        assert!(matches!(req, FinishRequestOutcome::ConfirmRequired { .. }));

        // Enter overlearning, then finish_overlearning -> must record early_done (NOT aborted!)
        eng.confirm_finish_focus(&conn, FinishChoice::Overlearn).unwrap();
        assert_eq!(eng.runtime.state, PomodoroPhase::Overlearning);
        clock.advance_secs(120);
        eng.finish_overlearning(&conn).unwrap();
        let sess = repo::list_focus_sessions(&conn, 5).unwrap();
        assert_eq!(sess[0].status, "early_done");
        assert!(sess[0].actual_sec >= 480);

        // Test break 60m cap
        eng.start_focus(&conn, None).unwrap();
        clock.advance_secs(1500);
        eng.tick(&conn).unwrap();
        assert_eq!(eng.runtime.state, PomodoroPhase::ShortBreak);
        assert_eq!(eng.extend_break(&conn, 55).unwrap(), 3600);
        assert!(eng.extend_break(&conn, 5).is_err());

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn task_cumulative_pause_persists_across_resumes_rounds_and_ignores_long_sleep() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let now_ms = 1_760_000_000_000i64;
        let t1 = repo::create_task(&conn, "任务一", "", &[], now_ms).unwrap();
        let t2 = repo::create_task(&conn, "任务二", "", &[], now_ms + 1).unwrap();

        eng.start_focus(&conn, Some(Some(t1.id))).unwrap();
        clock.advance_secs(120);
        eng.pause_focus(&conn).unwrap();
        clock.advance_secs(200);
        eng.resume_focus(&conn).unwrap();
        assert!((eng.runtime.task_paused_sec - 200.0).abs() < 0.1);

        // Pause again in same round -> continues from 200s!
        clock.advance_secs(60);
        eng.pause_focus(&conn).unwrap();
        clock.advance_secs(100);
        eng.sync_monotonic();
        assert!((eng.runtime.task_paused_sec - 300.0).abs() < 0.1);

        // Long OS sleep (> 15 min) while PAUSED must NOT pile onto stagnation!
        eng.checkpoint(&conn).unwrap();
        clock.simulate_sleep_secs(7200);
        let sleep_eff = eng.on_system_resume(&conn).unwrap();
        assert_eq!(sleep_eff, TickEffect::SleepIgnoredWhilePaused);
        assert!((eng.runtime.task_paused_sec - 300.0).abs() < 0.5);

        // Finish round naturally (task 1 still NOT crossed off) -> next round continues from 300s!
        eng.resume_focus(&conn).unwrap();
        clock.advance_secs(1320);
        eng.tick(&conn).unwrap();
        eng.exit_break(&conn, true).unwrap();
        assert!((eng.runtime.task_paused_sec - 300.0).abs() < 0.5);

        // Switching to task 2 shows task 2's independent 0s pause; switching back restores 300s!
        eng.select_current_task(&conn, Some(t2.id)).unwrap();
        assert_eq!(eng.runtime.task_paused_sec, 0.0);
        eng.select_current_task(&conn, Some(t1.id)).unwrap();
        assert!((eng.runtime.task_paused_sec - 300.0).abs() < 0.5);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn quick_strike_segments_focus_accurately_supports_lossless_undo_and_reset_round() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let now_ms = 1_760_000_000_000i64;
        let t1 = repo::create_task(&conn, "先看笔记", "", &[], now_ms).unwrap();
        let t2 = repo::create_task(&conn, "再写 Demo", "", &[], now_ms + 1).unwrap();

        // Start 25m focus on t1, run 10m (600s), quick strike-off t1!
        eng.start_focus(&conn, Some(Some(t1.id))).unwrap();
        clock.advance_secs(600);
        let out = eng.complete_current_task_quick(&conn).unwrap();
        assert_eq!(out.completed_task_id, t1.id);
        assert_eq!(out.next_task_id, Some(t2.id));
        assert!(!out.exited_pause);
        assert_eq!(eng.runtime.state, PomodoroPhase::Focusing);
        assert_eq!(eng.runtime.current_task_id, Some(t2.id));

        // Undo within 4s rolls back t1 done state & deletes slice cleanly!
        assert!(eng.undo_quick_complete(&conn).unwrap());
        assert_eq!(eng.runtime.current_task_id, Some(t1.id));
        assert!(!repo::get_task_by_id(&conn, t1.id).unwrap().unwrap().done);
        assert!(repo::list_focus_sessions(&conn, 10).unwrap().is_empty());

        // Now strike off t1 again at 10m, let t2 finish remaining 15m -> total todaySec MUST equal exact 1500s (ZERO double-counting)!
        let out2 = eng.complete_current_task_quick(&conn).unwrap();
        assert_eq!(out2.next_task_id, Some(t2.id));
        clock.advance_secs(900);
        let comp = eng.tick(&conn).unwrap();
        assert!(matches!(comp, TickEffect::FocusCompleted { .. }));

        let stats = repo::get_stats_summary(&conn, now_ms + 1_600_000).unwrap();
        assert_eq!(stats.today_sec, 1500);
        assert_eq!(stats.today_pomos, 1);
        let t1_final = repo::get_task_by_id(&conn, t1.id).unwrap().unwrap();
        let t2_final = repo::get_task_by_id(&conn, t2.id).unwrap().unwrap();
        assert_eq!(t1_final.actual_sec, 600);
        assert_eq!(t2_final.actual_sec, 900);
        assert_eq!(t2_final.done_pomo, 1);

        // Start a new round on t2, pause, then quick strike-off while PAUSED -> exits pause to IDLE!
        eng.exit_break(&conn, true).unwrap();
        clock.advance_secs(120);
        eng.pause_focus(&conn).unwrap();
        clock.advance_secs(180);
        let pause_strike = eng.complete_current_task_quick(&conn).unwrap();
        assert!(pause_strike.exited_pause);
        assert_eq!(eng.runtime.state, PomodoroPhase::Idle);
        assert_eq!(eng.runtime.current_task_id, None);

        // Test reset_active_round: >=5m preserves early_done, <5m discards cleanly
        let t3 = repo::create_task(&conn, "新任务三", "", &[], now_ms + 2).unwrap();
        eng.start_focus(&conn, Some(Some(t3.id))).unwrap();
        clock.advance_secs(120);
        let r_short = eng.reset_active_round(&conn).unwrap();
        assert_eq!(r_short.preserved_min, 0);
        assert_eq!(eng.runtime.state, PomodoroPhase::Idle);

        eng.start_focus(&conn, Some(Some(t3.id))).unwrap();
        clock.advance_secs(420); // 7m
        let r_long = eng.reset_active_round(&conn).unwrap();
        assert_eq!(r_long.preserved_min, 7);
        assert_eq!(eng.runtime.state, PomodoroPhase::Idle);
        let t3_after = repo::get_task_by_id(&conn, t3.id).unwrap().unwrap();
        assert_eq!(t3_after.actual_sec, 420);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn mid_focus_task_switch_and_segmented_finish_align_totals_without_double_count() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let now_ms = 1_760_000_000_000i64;
        let t1 = repo::create_task(&conn, "背单词", "", &[], now_ms).unwrap();
        let t2 = repo::create_task(&conn, "做阅读", "", &[], now_ms + 1).unwrap();
        let t3 = repo::create_task(&conn, "写作文", "", &[], now_ms + 2).unwrap();

        // Focus 10m on t1, then switch via select_current_task -> t1 gets 600s slice!
        eng.start_focus(&conn, Some(Some(t1.id))).unwrap();
        clock.advance_secs(600);
        eng.select_current_task(&conn, Some(t2.id)).unwrap();
        let t1_after = repo::get_task_by_id(&conn, t1.id).unwrap().unwrap();
        assert_eq!(t1_after.actual_sec, 600);

        // Focus only 30s (< 60s) on t2, then request finish -> reports has_prior_segment=true, segment_elapsed_min=0
        clock.advance_secs(30);
        let req = eng.request_finish_focus(&conn).unwrap();
        assert_eq!(
            req,
            FinishRequestOutcome::ConfirmRequired {
                elapsed_min: 11,
                segment_elapsed_min: 0,
                remaining_min: 15,
                has_prior_segment: true,
            }
        );
        // Confirming EarlyIdle skips writing a tiny <60s fragment while preserving t1's 600s!
        eng.confirm_finish_focus(&conn, FinishChoice::EarlyIdle).unwrap();
        let sess_after_1 = repo::list_focus_sessions(&conn, 10).unwrap();
        assert_eq!(sess_after_1.len(), 1);
        assert_eq!(sess_after_1[0].task_id, Some(t1.id));
        assert_eq!(sess_after_1[0].actual_sec, 600);

        // Round 2: focus 8m on t1, switch to t3, focus 3m (>= 60s), finish EarlyIdle -> both segments recorded cleanly
        eng.start_focus(&conn, Some(Some(t1.id))).unwrap();
        clock.advance_secs(480);
        eng.select_current_task(&conn, Some(t3.id)).unwrap();
        clock.advance_secs(180);
        let req2 = eng.request_finish_focus(&conn).unwrap();
        assert_eq!(
            req2,
            FinishRequestOutcome::ConfirmRequired {
                elapsed_min: 11,
                segment_elapsed_min: 3,
                remaining_min: 14,
                has_prior_segment: true,
            }
        );
        eng.confirm_finish_focus(&conn, FinishChoice::EarlyIdle).unwrap();

        let stats = repo::get_stats_summary(&conn, now_ms + 2_000_000).unwrap();
        assert_eq!(stats.today_sec, 600 + 480 + 180);
        assert_eq!(repo::get_task_by_id(&conn, t3.id).unwrap().unwrap().actual_sec, 180);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn overlearning_forbids_pause_and_synced_snapshot_reflects_live_clock() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let now_ms = 1_760_000_000_000i64;
        let t1 = repo::create_task(&conn, "精读论文", "", &[], now_ms).unwrap();
        let t2 = repo::create_task(&conn, "整理笔记", "", &[], now_ms + 1).unwrap();

        eng.start_focus(&conn, Some(Some(t1.id))).unwrap();
        clock.advance_secs(420); // 7m

        // synced_runtime_snapshot returns live elapsed seconds without requiring prior sync_monotonic
        let live = eng.synced_runtime_snapshot();
        assert!((live.confirmed_sec - 420.0).abs() < 0.01);

        // Enter OVERLEARNING (marks t1 done) -> pause_focus MUST fail instead of degrading to FOCUSING
        eng.confirm_finish_focus(&conn, FinishChoice::Overlearn).unwrap();
        assert_eq!(eng.runtime.state, PomodoroPhase::Overlearning);
        assert!(eng.pause_focus(&conn).is_err());
        assert_eq!(eng.runtime.state, PomodoroPhase::Overlearning);

        // Natural completion rotates done task t1 to next open task t2
        clock.advance_secs(1080);
        let eff = eng.tick(&conn).unwrap();
        assert!(matches!(eff, TickEffect::FocusCompleted { .. }));
        assert_eq!(eng.runtime.current_task_id, Some(t2.id));

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn deleting_active_focusing_task_after_60s_preserves_slice_without_fk_failure() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let now_ms = 1_760_000_000_000i64;
        let t1 = repo::create_task(&conn, "待删除当前任务", "", &[], now_ms).unwrap();
        let t2 = repo::create_task(&conn, "接班任务", "", &[], now_ms + 1).unwrap();

        eng.start_focus(&conn, Some(Some(t1.id))).unwrap();
        clock.advance_secs(180); // 3m >= 60s

        // Safe deletion sequence: switch away FIRST (recording slice), then delete task row
        let next_open = repo::first_open_task_id_excluding(&conn, t1.id).unwrap();
        assert_eq!(next_open, Some(t2.id));
        eng.select_current_task(&conn, next_open).unwrap();
        repo::delete_task(&conn, t1.id).unwrap();

        assert_eq!(eng.runtime.current_task_id, Some(t2.id));
        let sessions = repo::list_focus_sessions(&conn, 10).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].task_id, None);
        assert_eq!(sessions[0].task_title_snapshot, "待删除当前任务");
        assert_eq!(sessions[0].actual_sec, 180);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn audit_failed_finish_can_retry_once() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        eng.start_focus(&conn, None).unwrap();
        clock.advance_secs(1500);
        conn.execute_batch("CREATE TEMP TRIGGER fail BEFORE INSERT ON focus_sessions BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
        assert!(eng.tick(&conn).is_err());
        conn.execute_batch("DROP TRIGGER fail").unwrap();
        assert!(matches!(eng.tick(&conn).unwrap(), TickEffect::FocusCompleted { .. }));
        assert_eq!(eng.tick(&conn).unwrap(), TickEffect::None);
        assert_eq!(repo::list_focus_sessions(&conn, 10).unwrap().len(), 1);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_stale_break_action_preserves_focus() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        eng.start_focus(&conn, None).unwrap();
        clock.advance_secs(120);
        assert!(eng.exit_break(&conn, false).is_err());
        assert!(eng.start_focus(&conn, None).is_err());
        assert_eq!(eng.synced_runtime_snapshot().confirmed_sec, 120.0);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_last_seconds_adjustment_never_panics() {
        let settings = AppSettings { focus_min: 90, ..Default::default() };
        let (paths, conn, clock, mut eng) = setup_engine(settings);
        eng.start_focus(&conn, None).unwrap();
        clock.advance_secs(5399);
        assert!(eng.adjust_active_focus(&conn, -5).is_err());
        assert_eq!(eng.runtime.target_sec, 5400);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_adjustment_before_sleep_keeps_elapsed_time() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        eng.start_focus(&conn, None).unwrap();
        clock.advance_secs(4);
        eng.adjust_active_focus(&conn, 5).unwrap();
        clock.simulate_sleep_secs(60);
        eng.on_system_resume(&conn).unwrap();
        assert_eq!(eng.runtime.confirmed_sec, 64.0);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_late_failure_rolls_back_task_and_timer_together() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let task = repo::create_task(&conn, "retry", "", &[], 1000).unwrap();
        eng.start_focus(&conn, Some(Some(task.id))).unwrap();
        clock.advance_secs(1500);
        conn.execute_batch("CREATE TEMP TRIGGER fail BEFORE UPDATE ON runtime_state BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
        assert!(eng.tick(&conn).is_err());
        assert_eq!(eng.runtime.state, PomodoroPhase::Focusing);
        assert_eq!(repo::list_tasks(&conn).unwrap()[0].done_pomo, 0);
        assert!(repo::list_focus_sessions(&conn, 10).unwrap().is_empty());
        conn.execute_batch("DROP TRIGGER fail").unwrap();
        eng.tick(&conn).unwrap();
        assert_eq!(repo::list_tasks(&conn).unwrap()[0].done_pomo, 1);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_1000_rounds_have_one_credit_each() {
        let (paths, conn, clock, mut eng) = setup_engine(AppSettings::default());
        let task = repo::create_task(&conn, "long run", "", &[], 1000).unwrap();
        eng.start_focus(&conn, Some(Some(task.id))).unwrap();
        for _ in 0..1000 {
            clock.advance_secs(1500);
            assert!(matches!(eng.tick(&conn).unwrap(), TickEffect::FocusCompleted { .. }));
            assert_eq!(eng.tick(&conn).unwrap(), TickEffect::None);
            eng.exit_break(&conn, true).unwrap();
        }
        let task = repo::get_task_by_id(&conn, task.id).unwrap().unwrap();
        assert_eq!(task.done_pomo, 1000);
        assert_eq!(task.actual_sec, 1_500_000);
        assert_eq!(repo::query_focus_sessions(&conn, 40, 960, "valid").unwrap().items.len(), 40);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }
}
