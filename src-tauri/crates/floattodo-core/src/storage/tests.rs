#[cfg(test)]
#[allow(clippy::module_inception)]
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    use crate::domain::models::{
        AppSettings, BreakKind, PomodoroPhase, PreBreakSurface, RuntimeSnapshot, WindowSurface,
    };
    use crate::infra::paths::AppPaths;
    use crate::storage::{db, recovery, repo};

    static COUNTER: AtomicU64 = AtomicU64::new(1);

    fn temp_paths(tag: &str) -> AppPaths {
        let id = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "floattodo_db_test_{}_{}_{}",
            tag,
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        AppPaths::from_base_dir(dir).expect("create temp paths")
    }

    #[test]
    fn saving_one_setting_does_not_touch_other_keys() {
        let paths = temp_paths("setting_writes");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        let mut settings = AppSettings::default();
        repo::save_settings(&conn, &settings, 100).unwrap();
        let before = conn.total_changes();
        repo::save_settings(&conn, &settings, 200).unwrap();
        assert_eq!(conn.total_changes(), before);
        settings.capsule_show_time = !settings.capsule_show_time;
        repo::save_settings(&conn, &settings, 300).unwrap();
        assert_eq!(conn.total_changes(), before + 1);
        assert_eq!(repo::load_settings(&conn).unwrap().capsule_show_time, settings.capsule_show_time);
        drop(conn);
        let _ = fs::remove_dir_all(paths.data_dir);
    }

    #[test]
    fn unchanged_task_save_preserves_timestamp_and_substep_identity() {
        let paths = temp_paths("no_op_save");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        let t = repo::create_task(&conn, "A", "B", &["C".into()], 100).unwrap();
        let same = repo::update_task(&conn, t.id, " A ", "B", &[" C ".into(), "".into()], 200).unwrap();
        assert_eq!(same.updated_at, 100);
        assert_eq!(same.subs[0].id, t.subs[0].id);
        repo::set_task_done(&conn, t.id, false, 210).unwrap();
        repo::credit_task_focus(&conn, t.id, 0, 0, 220).unwrap();
        assert_eq!(repo::get_task_by_id(&conn, t.id).unwrap().unwrap().updated_at, 100);
        let edit = repo::update_task(&conn, t.id, "A", "B", &["D".into()], 300).unwrap();
        assert_eq!(edit.updated_at, 300);
        let edit = repo::update_task(&conn, t.id, "A", "changed", &["D".into()], 400).unwrap();
        assert_eq!(edit.updated_at, 400);
        drop(conn);
        let _ = fs::remove_dir_all(paths.data_dir);
    }

    #[test]
    fn sqlite_crud_foreign_keys_and_real_7day_stats() {
        let paths = temp_paths("crud");
        let (conn, info) = db::open_and_initialize(&paths).expect("init db");
        assert!(!info.recovered_from_corrupt);

        let now = chrono::Utc::now().timestamp_millis();
        let t1 = repo::create_task(
            &conn,
            "精读操作系统",
            "页表与TLB",
            &["PTE结构".into(), "置换算法".into()],
            now,
        )
        .expect("create task");
        assert_eq!(t1.subs.len(), 2);

        // Toggle substep 0 done, then update task keeping substep 0 text -> done must persist!
        assert!(repo::toggle_substep(&conn, t1.id, t1.subs[0].id).expect("toggle sub"));
        let t1_upd = repo::update_task(
            &conn,
            t1.id,
            "精读操作系统（二刷）",
            "更新备注",
            &["PTE结构".into(), "新增步骤".into()],
            now + 1000,
        )
        .expect("update task");
        assert!(t1_upd.subs[0].done);
        assert!(!t1_upd.subs[1].done);

        // Later item -> promote to task
        let later = repo::add_later_item(&conn, "回复导师邮件", now).expect("add later");
        let promoted = repo::promote_later_to_task(&conn, later.id, now + 500).expect("promote");
        assert_eq!(promoted.name, "回复导师邮件");
        assert!(repo::list_later_items(&conn).unwrap().is_empty());

        // Insert real focus session -> verify stats reflect exact seconds with zero fake baseline
        repo::insert_session(
            &conn,
            &repo::NewSessionInput {
                task_id: Some(t1.id),
                task_title_snapshot: &t1_upd.name,
                kind: "focus",
                status: "completed",
                source: "timer",
                started_at: now - 1_500_000,
                ended_at: now,
                target_sec: 1500,
                actual_sec: 1500,
                paused_sec: 0,
                pause_count: 0,
                pomo_credit: 1,
                note: "扎实",
            },
            now,
        )
        .expect("insert session");

        let stats = repo::get_stats_summary(&conn, now).expect("stats");
        assert_eq!(stats.today_sec, 1500);
        assert_eq!(stats.week_sec, 1500);
        assert_eq!(stats.today_pomos, 1);
        assert_eq!(stats.bars.len(), 7);
        assert_eq!(stats.bars[6].label, "今");
        assert_eq!(stats.bars[6].pomos, 1);

        // Deleting task preserves session via ON DELETE SET NULL + task_title_snapshot
        repo::delete_task(&conn, t1.id).expect("delete task");
        let sessions = repo::list_focus_sessions(&conn, 10).expect("list sessions");
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].task_id, None);
        assert_eq!(sessions[0].task_title_snapshot, "精读操作系统（二刷）");

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn corrupt_database_quarantines_and_restores_from_backup() {
        let paths = temp_paths("corrupt");
        let now = chrono::Utc::now().timestamp_millis();
        {
            let (conn, _) = db::open_and_initialize(&paths).expect("init");
            repo::create_task(&conn, "重要任务不可丢失", "", &[], now).expect("create");
            // Create a fresh verified backup after task insertion
            let backup_file = paths.backups_dir.join("floattodo-9999-12-31.db");
            db::vacuum_into(&conn, &backup_file).expect("backup");
        }

        // Corrupt primary DB with garbage bytes
        fs::write(&paths.db_path, b"NOT A VALID SQLITE DATABASE FILE!!!").expect("corrupt write");

        let (conn, info) = db::open_and_initialize(&paths).expect("auto recover");
        assert!(info.recovered_from_corrupt);
        assert!(info.backup_restored_from.is_some());
        let tasks = repo::list_tasks(&conn).expect("list recovered tasks");
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].name, "重要任务不可丢失");

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn crash_recovery_resumes_or_credits_accurately() {
        let paths = temp_paths("recovery");
        let (conn, _) = db::open_and_initialize(&paths).expect("init");
        let settings = AppSettings::default();
        let now = chrono::Utc::now().timestamp_millis();

        // Case 1: Mid-focus resume after 2 min offline
        let rt1 = RuntimeSnapshot {
            state: PomodoroPhase::Focusing,
            surface: WindowSurface::Capsule,
            capsule_visible: true,
            pre_break_surface: PreBreakSurface::Capsule,
            current_task_id: None,
            cycle_index: 1,
            phase_token: 2,
            completed_token: 1,
            target_sec: 1500,
            confirmed_sec: 600.0,
            segment_confirmed_sec: 0.0,
            paused_sec: 0.0,
            task_paused_sec: 0.0,
            pause_count: 0,
            started_at_ms: Some(now - 720_000),
            segment_started_at_ms: Some(now - 720_000),
            last_checkpoint_ms: now - 120_000,
            last_break_kind: BreakKind::Short,
        };
        let (rec1, msg1) = recovery::recover_runtime_state(&conn, &settings, rt1, now).expect("rec1");
        assert_eq!(rec1.state, PomodoroPhase::Focusing);
        assert!((rec1.confirmed_sec - 720.0).abs() < 1.0);
        assert!(msg1.is_some());

        // Case 2: Completed while hidden/closed 2 min ago -> credits 1 pomo & transitions to ShortBreak
        let rt2 = RuntimeSnapshot {
            state: PomodoroPhase::Focusing,
            surface: WindowSurface::Capsule,
            capsule_visible: false,
            pre_break_surface: PreBreakSurface::Hidden,
            current_task_id: None,
            cycle_index: 1,
            phase_token: 3,
            completed_token: 2,
            target_sec: 1500,
            confirmed_sec: 1450.0,
            segment_confirmed_sec: 0.0,
            paused_sec: 0.0,
            task_paused_sec: 0.0,
            pause_count: 0,
            started_at_ms: Some(now - 1_570_000),
            segment_started_at_ms: Some(now - 1_570_000),
            last_checkpoint_ms: now - 120_000,
            last_break_kind: BreakKind::Short,
        };
        let (rec2, msg2) = recovery::recover_runtime_state(&conn, &settings, rt2, now).expect("rec2");
        assert_eq!(rec2.state, PomodoroPhase::ShortBreak);
        assert_eq!(rec2.surface, WindowSurface::Rest);
        assert!(rec2.capsule_visible);
        assert_eq!(rec2.cycle_index, 2);
        assert!(msg2.is_some());
        assert_eq!(repo::list_focus_sessions(&conn, 10).unwrap().len(), 1);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn capsule_size_settings_persist_clamp_and_stay_backward_compatible() {
        let paths = temp_paths("capsule_size");
        let (conn, _) = db::open_and_initialize(&paths).expect("init");
        let now = chrono::Utc::now().timestamp_millis();

        // Legacy database without capsule size keys loads defaults cleanly
        let initial = repo::load_settings(&conn).expect("load defaults");
        assert_eq!(initial.capsule_width, 320);
        assert_eq!(initial.capsule_height, 52);
        assert!(!initial.capsule_custom_size);
        assert_eq!(initial.effective_capsule_logical_size(), (320.0, 52.0));

        // Saving out-of-range values clamps cleanly on reload
        let mut custom = initial.clone();
        custom.capsule_width = 999;
        custom.capsule_height = 10;
        custom.capsule_custom_size = true;
        custom.clamp_in_place();
        repo::save_settings(&conn, &custom, now).expect("save custom");

        let reloaded = repo::load_settings(&conn).expect("reload custom");
        assert_eq!(reloaded.capsule_width, 640);
        assert_eq!(reloaded.capsule_height, 40);
        assert!(reloaded.capsule_custom_size);
        assert_eq!(reloaded.effective_capsule_logical_size(), (640.0, 40.0));

        // Resetting back to default restores show-time / hide-time behavior
        let mut reset = reloaded;
        reset.capsule_custom_size = false;
        reset.capsule_width = 320;
        reset.capsule_height = 52;
        reset.capsule_show_time = false;
        repo::save_settings(&conn, &reset, now + 1000).expect("save reset");
        let after_reset = repo::load_settings(&conn).expect("reload reset");
        assert!(!after_reset.capsule_custom_size);
        assert_eq!(after_reset.effective_capsule_logical_size(), (294.0, 52.0));

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn v2_migration_persists_task_paused_sec_and_settings_default() {
        let paths = temp_paths("v2_pause");
        let (conn, _) = db::open_and_initialize(&paths).expect("init v2");
        let ver: i32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("schema version");
        assert_eq!(ver, 2);

        let now = chrono::Utc::now().timestamp_millis();
        let settings = repo::load_settings(&conn).expect("settings");
        assert!(settings.pause_warning_card_enabled);

        let t = repo::create_task(&conn, "测试累计暂停", "", &[], now).expect("create");
        assert_eq!(t.paused_sec, 0.0);
        repo::set_task_paused_sec(&conn, t.id, 425.5).expect("set pause");
        let loaded = repo::get_task_by_id(&conn, t.id).expect("get").expect("some");
        assert!((loaded.paused_sec - 425.5).abs() < 0.01);

        // Toggle done -> undone resets paused_sec to 0 cleanly
        assert!(repo::toggle_task_done(&conn, t.id, now + 2000).expect("mark done"));
        assert!(!repo::toggle_task_done(&conn, t.id, now + 3000).expect("reopen"));
        let reopened = repo::get_task_by_id(&conn, t.id).expect("get").expect("some");
        assert_eq!(reopened.paused_sec, 0.0);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn delete_session_rolls_back_task_credits_and_restore_recovers_losslessly() {
        let paths = temp_paths("delete_restore");
        let (conn, _) = db::open_and_initialize(&paths).expect("init");
        let now = chrono::Utc::now().timestamp_millis();
        let t = repo::create_task(&conn, "复习数据结构", "", &[], now).unwrap();

        let s_comp = repo::insert_session(
            &conn,
            &repo::NewSessionInput {
                task_id: Some(t.id),
                task_title_snapshot: &t.name,
                kind: "focus",
                status: "completed",
                source: "timer",
                started_at: now - 3_600_000,
                ended_at: now - 2_100_000,
                target_sec: 1500,
                actual_sec: 1500,
                paused_sec: 90,
                pause_count: 1,
                pomo_credit: 1,
                note: "红黑树旋转",
            },
            now,
        )
        .unwrap();
        let _s_early = repo::insert_session(
            &conn,
            &repo::NewSessionInput {
                task_id: Some(t.id),
                task_title_snapshot: &t.name,
                kind: "focus",
                status: "early_done",
                source: "timer",
                started_at: now - 1_200_000,
                ended_at: now - 600_000,
                target_sec: 1500,
                actual_sec: 600,
                paused_sec: 0,
                pause_count: 0,
                pomo_credit: 0,
                note: "",
            },
            now,
        )
        .unwrap();

        let t_before = repo::get_task_by_id(&conn, t.id).unwrap().unwrap();
        assert_eq!(t_before.done_pomo, 1);
        assert_eq!(t_before.actual_sec, 2100);

        // Delete completed session -> task done_pomo & actual_sec roll back immediately
        let deleted = repo::delete_session(&conn, s_comp.id, now + 1000)
            .unwrap()
            .expect("deleted snapshot");
        let t_after_del = repo::get_task_by_id(&conn, t.id).unwrap().unwrap();
        assert_eq!(t_after_del.done_pomo, 0);
        assert_eq!(t_after_del.actual_sec, 600);
        let stats_del = repo::get_stats_summary(&conn, now + 1000).unwrap();
        assert_eq!(stats_del.today_pomos, 0);
        assert_eq!(stats_del.today_sec, 600);

        // Restore deleted session -> exact timestamps, note & task credits return
        let restored = repo::restore_session(&conn, &deleted, now + 2000).unwrap();
        assert_eq!(restored.started_at, s_comp.started_at);
        assert_eq!(restored.ended_at, s_comp.ended_at);
        assert_eq!(restored.stat_day, s_comp.stat_day);
        assert_eq!(restored.note, "红黑树旋转");
        let t_after_restore = repo::get_task_by_id(&conn, t.id).unwrap().unwrap();
        assert_eq!(t_after_restore.done_pomo, 1);
        assert_eq!(t_after_restore.actual_sec, 2100);

        // Delete session, delete its task, then restore -> gracefully falls back to task_id = None
        let deleted2 = repo::delete_session(&conn, restored.id, now + 3000)
            .unwrap()
            .expect("deleted2");
        repo::delete_task(&conn, t.id).unwrap();
        let restored_orphan = repo::restore_session(&conn, &deleted2, now + 4000).unwrap();
        assert_eq!(restored_orphan.task_id, None);
        assert_eq!(restored_orphan.task_title_snapshot, "复习数据结构");

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn query_focus_sessions_paginates_filters_and_computes_exact_full_day_totals() {
        let paths = temp_paths("query_page");
        let (conn, _) = db::open_and_initialize(&paths).expect("init");
        let now = chrono::Utc::now().timestamp_millis();
        let day_ms = 86_400_000i64;
        let today = repo::local_stat_day_from_ms(now);
        let yesterday = repo::local_stat_day_from_ms(now - day_ms);

        // Today: 2 valid (1500 + 900 = 2400s) + 1 aborted (45s)
        for (idx, (status, actual, credit)) in [
            ("completed", 1500, 1),
            ("aborted", 45, 0),
            ("early_done", 900, 0),
        ]
        .into_iter()
        .enumerate()
        {
            let end = now - (idx as i64) * 300_000;
            repo::insert_session(
                &conn,
                &repo::NewSessionInput {
                    task_id: None,
                    task_title_snapshot: "自由专注",
                    kind: "focus",
                    status,
                    source: "timer",
                    started_at: end - actual * 1000,
                    ended_at: end,
                    target_sec: 1500,
                    actual_sec: actual,
                    paused_sec: 0,
                    pause_count: 0,
                    pomo_credit: credit,
                    note: "",
                },
                now,
            )
            .unwrap();
        }
        // Yesterday: 1 manual (1800s, credit=0)
        repo::insert_session(
            &conn,
            &repo::NewSessionInput {
                task_id: None,
                task_title_snapshot: "离线阅读",
                kind: "focus",
                status: "completed",
                source: "manual",
                started_at: now - day_ms - 1_800_000,
                ended_at: now - day_ms,
                target_sec: 1800,
                actual_sec: 1800,
                paused_sec: 0,
                pause_count: 0,
                pomo_credit: 0,
                note: "",
            },
            now,
        )
        .unwrap();
        // 10 days ago: outside rolling 7-day window
        repo::insert_session(
            &conn,
            &repo::NewSessionInput {
                task_id: None,
                task_title_snapshot: "历史记录",
                kind: "focus",
                status: "completed",
                source: "timer",
                started_at: now - 10 * day_ms - 1_500_000,
                ended_at: now - 10 * day_ms,
                target_sec: 1500,
                actual_sec: 1500,
                paused_sec: 0,
                pause_count: 0,
                pomo_credit: 1,
                note: "",
            },
            now,
        )
        .unwrap();

        // Page 1 of size 2 cuts right through today's records, yet day_totals[today] MUST equal full 2400s!
        let p1 = repo::query_focus_sessions(&conn, 2, 0, "all").unwrap();
        assert_eq!(p1.items.len(), 2);
        assert_eq!(p1.total, 5);
        assert!(p1.has_more);
        assert_eq!(p1.day_totals.get(&today), Some(&2400));

        // Valid-only filter excludes aborted
        let valid_page = repo::query_focus_sessions(&conn, 10, 0, "valid").unwrap();
        assert_eq!(valid_page.total, 4);
        assert!(!valid_page.has_more);
        assert!(valid_page.items.iter().all(|s| s.status != "aborted"));
        assert_eq!(valid_page.day_totals.get(&yesterday), Some(&1800));

        // Stats summary tracks focus_sec & valid_count per bar and excludes 10-days-ago session
        let stats = repo::get_stats_summary(&conn, now).unwrap();
        assert_eq!(stats.today_sec, 2400);
        assert_eq!(stats.today_pomos, 1);
        assert_eq!(stats.week_sec, 2400 + 1800);
        let today_bar = stats.bars.iter().find(|b| b.is_today).unwrap();
        assert_eq!(today_bar.focus_sec, 2400);
        assert_eq!(today_bar.valid_count, 2);
        let y_bar = stats.bars.iter().find(|b| b.stat_day == yesterday).unwrap();
        assert_eq!(y_bar.pomos, 0);
        assert_eq!(y_bar.focus_sec, 1800);
        assert_eq!(y_bar.valid_count, 1);

        // Note validation rejects > 200 chars
        let too_long = "字".repeat(201);
        assert!(repo::update_session_note(&conn, p1.items[0].id, &too_long).is_err());

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn recovery_after_pause_and_segment_never_inverts_timestamps_and_rotates_overlearning() {
        let paths = temp_paths("recovery_segment");
        let (conn, _) = db::open_and_initialize(&paths).expect("init");
        let settings = AppSettings::default();
        let now = chrono::Utc::now().timestamp_millis();

        let t1 = repo::create_task(&conn, "已完成旧任务", "", &[], now - 3_600_000).unwrap();
        let t2 = repo::create_task(&conn, "下一个待办", "", &[], now - 3_500_000).unwrap();
        repo::set_task_done(&conn, t1.id, true, now - 600_000).unwrap();

        // Simulate OVERLEARNING where user paused 10m and switched segment late:
        // started_at_ms = now - 36m, target_sec = 25m, segment_started_at_ms = now - 10m,
        // last_checkpoint_ms = now - 2m (1m left when closed -> completed 1m ago).
        let seg_start = now - 10 * 60_000;
        let rt = RuntimeSnapshot {
            state: PomodoroPhase::Overlearning,
            surface: WindowSurface::Capsule,
            capsule_visible: true,
            pre_break_surface: PreBreakSurface::Capsule,
            current_task_id: Some(t1.id),
            cycle_index: 0,
            phase_token: 5,
            completed_token: 4,
            target_sec: 1500,
            confirmed_sec: 1440.0,
            segment_confirmed_sec: 900.0,
            paused_sec: 600.0,
            task_paused_sec: 600.0,
            pause_count: 1,
            started_at_ms: Some(now - 36 * 60_000),
            segment_started_at_ms: Some(seg_start),
            last_checkpoint_ms: now - 120_000,
            last_break_kind: BreakKind::Short,
        };

        let (rec, _) = recovery::recover_runtime_state(&conn, &settings, rt, now).unwrap();
        assert_eq!(rec.current_task_id, Some(t2.id));
        let sessions = repo::list_focus_sessions(&conn, 5).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].started_at, seg_start);
        assert!(sessions[0].ended_at >= sessions[0].started_at);
        assert!(sessions[0].ended_at <= now);
        assert_eq!(sessions[0].actual_sec, 600);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn corrupt_recovery_prefers_newer_daily_backup_over_older_pre_migration_backup() {
        let paths = temp_paths("corrupt_mtime");
        let now = chrono::Utc::now().timestamp_millis();
        {
            let (conn, _) = db::open_and_initialize(&paths).expect("init");
            repo::create_task(&conn, "旧版本任务", "", &[], now - 10_000).unwrap();
            let old_pre = paths.backups_dir.join("pre-migration-v1-20260101-120000.db");
            db::vacuum_into(&conn, &old_pre).unwrap();

            // Wait slightly so filesystem mtime is strictly newer on the daily backup
            std::thread::sleep(std::time::Duration::from_millis(60));

            repo::create_task(&conn, "最新每日备份任务", "", &[], now).unwrap();
            let newer_daily = paths.backups_dir.join("floattodo-2026-06-15.db");
            db::vacuum_into(&conn, &newer_daily).unwrap();
        }

        fs::write(&paths.db_path, b"CORRUPTED_DB_PAYLOAD").unwrap();
        let (conn, info) = db::open_and_initialize(&paths).expect("recover");
        assert!(info.recovered_from_corrupt);
        assert_eq!(
            info.backup_restored_from.as_deref(),
            Some("floattodo-2026-06-15.db")
        );
        let names: Vec<String> = repo::list_tasks(&conn)
            .unwrap()
            .into_iter()
            .map(|t| t.name)
            .collect();
        assert!(names.contains(&"最新每日备份任务".to_string()));

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn task_note_and_substep_length_validation_enforces_bounds() {
        let paths = temp_paths("task_validation");
        let (conn, _) = db::open_and_initialize(&paths).expect("init");
        let now = chrono::Utc::now().timestamp_millis();

        let long_note = "备".repeat(1001);
        assert!(repo::create_task(&conn, "正常标题", &long_note, &[], now).is_err());

        let long_sub = "步".repeat(201);
        assert!(repo::create_task(&conn, "正常标题", "", &[long_sub], now).is_err());

        let ok_note = "备".repeat(1000);
        let ok_sub = "步".repeat(200);
        let created = repo::create_task(&conn, "边界通过", &ok_note, &[ok_sub], now).unwrap();
        assert_eq!(created.note.chars().count(), 1000);
        assert_eq!(created.subs.len(), 1);

        drop(conn);
        let _ = fs::remove_dir_all(&paths.data_dir);
    }

    #[test]
    fn audit_recovery_rollback_does_not_duplicate_credit() {
        let paths = temp_paths("retry");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        let settings = AppSettings::default();
        let mut rt = RuntimeSnapshot::idle(1000, 25);
        rt.state = PomodoroPhase::Focusing;
        rt.phase_token = 1;
        rt.current_task_id = Some(repo::create_task(&conn, "retry", "", &[], 1000).unwrap().id);
        repo::save_runtime_state(&conn, &rt).unwrap();
        conn.execute_batch("CREATE TEMP TRIGGER fail BEFORE UPDATE ON runtime_state BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
        assert!(recovery::recover_runtime_state(&conn, &settings, rt.clone(), 1501000).is_err());
        conn.execute_batch("DROP TRIGGER fail").unwrap();
        recovery::recover_runtime_state(&conn, &settings, rt, 1501000).unwrap();
        assert_eq!(repo::list_tasks(&conn).unwrap()[0].done_pomo, 1);
        assert_eq!(repo::list_focus_sessions(&conn, 10).unwrap().len(), 1);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_empty_backup_cannot_mask_real_data() {
        let paths = temp_paths("empty");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        repo::create_task(&conn, "keep", "", &[], 1000).unwrap();
        db::vacuum_into(&conn, &paths.backups_dir.join("floattodo-9999-12-30.db")).unwrap();
        drop(conn);
        let empty = paths.backups_dir.join("floattodo-9999-12-31.db");
        fs::write(&empty, []).unwrap();
        fs::write(&paths.db_path, b"damaged database").unwrap();
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        assert_eq!(repo::list_tasks(&conn).unwrap().len(), 1);
        assert_eq!(fs::metadata(empty).unwrap().len(), 0);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_promotion_failure_is_atomic() {
        let paths = temp_paths("promote");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        let item = repo::add_later_item(&conn, "idea", 1000).unwrap();
        conn.execute_batch("CREATE TEMP TRIGGER fail BEFORE DELETE ON later_items BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
        assert!(repo::promote_later_to_task(&conn, item.id, 2000).is_err());
        assert!(repo::list_tasks(&conn).unwrap().is_empty());
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_duplicate_substeps_keep_independent_progress() {
        let paths = temp_paths("substeps");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        let subs = ["review".to_string(), "review".to_string()];
        let task = repo::create_task(&conn, "draft", "", &subs, 1000).unwrap();
        repo::toggle_substep(&conn, task.id, task.subs[0].id).unwrap();
        let edited = repo::update_task(&conn, task.id, "new title", "", &subs, 2000).unwrap();
        assert!(edited.subs[0].done);
        assert!(!edited.subs[1].done);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_truncated_primary_uses_last_good_backup() {
        let paths = temp_paths("truncated");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        repo::create_task(&conn, "keep", "", &[], 1000).unwrap();
        db::vacuum_into(&conn, &paths.backups_dir.join("floattodo-9999-12-31.db")).unwrap();
        drop(conn);
        fs::write(&paths.db_path, []).unwrap();
        let (conn, info) = db::open_and_initialize(&paths).unwrap();
        assert!(info.backup_restored_from.is_some());
        assert_eq!(repo::list_tasks(&conn).unwrap().len(), 1);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }

    #[test]
    fn audit_failed_vacuum_preserves_previous_backup() {
        let paths = temp_paths("vacuum");
        let (conn, _) = db::open_and_initialize(&paths).unwrap();
        let backup = paths.backups_dir.join("test.db");
        db::vacuum_into(&conn, &backup).unwrap();
        let before = fs::read(&backup).unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        assert!(db::vacuum_into(&tx, &backup).is_err());
        tx.rollback().unwrap();
        assert_eq!(fs::read(&backup).unwrap(), before);
        drop(conn);
        fs::remove_dir_all(paths.data_dir).unwrap();
    }
}
