use rusqlite::Connection;

use crate::domain::models::{
    AppSettings, BreakKind, PomodoroPhase, RuntimeSnapshot, WindowSurface,
    EARLY_FINISH_THRESHOLD_SEC,
};
use crate::infra::error::AppError;
use crate::storage::repo::{self, NewSessionInput};

const FOCUS_STALE_SEC: f64 = 4.0 * 3600.0;
const BREAK_STALE_SEC: f64 = 2.0 * 3600.0;

fn fmt_mm_ss(sec: f64) -> String {
    let s = sec.max(0.0).ceil() as i64;
    format!("{:02}:{:02}", s / 60, s % 60)
}

/// Reconciles persisted `runtime_state` against current wall-clock UTC time after restart / crash.
/// Implements the exact recovery matrix documented in docs/DATABASE.md §4.3.
pub fn recover_runtime_state(
    conn: &Connection,
    settings: &AppSettings,
    mut rt: RuntimeSnapshot,
    now_ms: i64,
) -> Result<(RuntimeSnapshot, Option<String>), AppError> {
    let tx = conn.unchecked_transaction()?;
    // Re-validate bound task reference
    if let Some(tid) = rt.current_task_id {
        if repo::get_task_by_id(conn, tid)?.is_none() {
            rt.current_task_id = repo::first_open_task_id(conn)?;
        }
    }
    rt.cycle_index = rt.cycle_index.clamp(0, settings.cycles_per_long);

    let prev_checkpoint_ms = rt.last_checkpoint_ms;
    let delta_sec = ((now_ms - prev_checkpoint_ms).max(0) as f64) / 1000.0;
    rt.last_checkpoint_ms = now_ms;

    let notice = match rt.state {
        PomodoroPhase::Focusing | PomodoroPhase::Overlearning => {
            let was_overlearning = rt.state == PomodoroPhase::Overlearning;
            let total = rt.confirmed_sec + delta_sec;
            let target = rt.target_sec.max(60) as f64;
            if total < target {
                rt.confirmed_sec = total;
                Some(format!("已恢复上次专注 · 剩余 {}", fmt_mm_ss(target - total)))
            } else if delta_sec < FOCUS_STALE_SEC {
                let overflow_sec = (total - target).max(0.0);
                // Completed while closed: idempotently credit 1 full pomodoro
                if rt.completed_token != rt.phase_token {
                    rt.completed_token = rt.phase_token;
                    let title = resolve_task_title(conn, rt.current_task_id)?;
                    let seg_actual = (target - rt.segment_confirmed_sec).max(0.0).round() as i64;
                    let start_ms = rt
                        .segment_started_at_ms
                        .or(rt.started_at_ms)
                        .unwrap_or(now_ms - seg_actual * 1000);
                    let overflow_ms = (overflow_sec * 1000.0).round() as i64;
                    let end_ms = (now_ms - overflow_ms).clamp(start_ms.min(now_ms), now_ms);
                    repo::insert_session(
                        conn,
                        &NewSessionInput {
                            task_id: rt.current_task_id,
                            task_title_snapshot: &title,
                            kind: "focus",
                            status: "completed",
                            source: "timer",
                            started_at: start_ms,
                            ended_at: end_ms,
                            target_sec: rt.target_sec,
                            actual_sec: seg_actual,
                            paused_sec: rt.paused_sec.round() as i64,
                            pause_count: rt.pause_count,
                            pomo_credit: 1,
                            note: "",
                        },
                        now_ms,
                    )?;
                    rt.cycle_index = (rt.cycle_index + 1).min(settings.cycles_per_long);
                }

                if was_overlearning {
                    rt.current_task_id = repo::first_open_task_id(conn)?;
                }

                let next_kind = if rt.cycle_index >= settings.cycles_per_long {
                    BreakKind::Long
                } else {
                    BreakKind::Short
                };
                rt.last_break_kind = next_kind;

                let break_dur = (if next_kind == BreakKind::Long {
                    settings.long_break_min
                } else {
                    settings.short_break_min
                } as i64)
                    * 60;

                if settings.auto_enter_break && overflow_sec < break_dur as f64 {
                    rt.state = if next_kind == BreakKind::Long {
                        PomodoroPhase::LongBreak
                    } else {
                        PomodoroPhase::ShortBreak
                    };
                    rt.surface = WindowSurface::Rest;
                    rt.capsule_visible = true;
                    rt.target_sec = break_dur;
                    rt.confirmed_sec = overflow_sec;
                    rt.segment_confirmed_sec = 0.0;
                    rt.paused_sec = 0.0;
                    rt.pause_count = 0;
                    rt.started_at_ms = Some(now_ms - (overflow_sec * 1000.0) as i64);
                    rt.segment_started_at_ms = None;
                    Some("关闭期间专注已完成，已衔接休息计时".to_string())
                } else {
                    rt.state = if settings.auto_enter_break {
                        PomodoroPhase::BreakDone
                    } else {
                        PomodoroPhase::Idle
                    };
                    rt.surface = if settings.auto_enter_break {
                        WindowSurface::Rest
                    } else {
                        WindowSurface::Standard
                    };
                    rt.capsule_visible = true;
                    rt.confirmed_sec = 0.0;
                    rt.segment_confirmed_sec = 0.0;
                    rt.paused_sec = 0.0;
                    rt.pause_count = 0;
                    rt.target_sec = (settings.focus_min as i64) * 60;
                    rt.started_at_ms = None;
                    rt.segment_started_at_ms = None;
                    Some("关闭期间专注已完成，已补记 1 番茄".to_string())
                }
            } else {
                // Stale (> 4 hours): preserve early_done if >= 5m had been confirmed in current segment
                let seg_confirmed = (rt.confirmed_sec - rt.segment_confirmed_sec).max(0.0);
                if seg_confirmed >= EARLY_FINISH_THRESHOLD_SEC {
                    let title = resolve_task_title(conn, rt.current_task_id)?;
                    let start_ms = rt
                        .segment_started_at_ms
                        .or(rt.started_at_ms)
                        .unwrap_or(now_ms - (seg_confirmed as i64) * 1000);
                    let end_ms = prev_checkpoint_ms.clamp(start_ms.min(now_ms), now_ms);
                    repo::insert_session(
                        conn,
                        &NewSessionInput {
                            task_id: rt.current_task_id,
                            task_title_snapshot: &title,
                            kind: "focus",
                            status: "early_done",
                            source: "timer",
                            started_at: start_ms,
                            ended_at: end_ms,
                            target_sec: rt.target_sec,
                            actual_sec: seg_confirmed.round() as i64,
                            paused_sec: rt.paused_sec.round() as i64,
                            pause_count: rt.pause_count,
                            pomo_credit: 0,
                            note: "",
                        },
                        now_ms,
                    )?;
                }
                if was_overlearning {
                    rt.current_task_id = repo::first_open_task_id(conn)?;
                }
                rt.state = PomodoroPhase::Idle;
                rt.surface = WindowSurface::Standard;
                rt.capsule_visible = true;
                rt.confirmed_sec = 0.0;
                rt.segment_confirmed_sec = 0.0;
                rt.paused_sec = 0.0;
                rt.pause_count = 0;
                rt.target_sec = (settings.focus_min as i64) * 60;
                rt.started_at_ms = None;
                rt.segment_started_at_ms = None;
                Some("已清理上次超时未结束的专注会话".to_string())
            }
        }
        PomodoroPhase::ShortBreak | PomodoroPhase::LongBreak => {
            let total = rt.confirmed_sec + delta_sec;
            let target = rt.target_sec.max(60) as f64;
            let was_long = rt.state == PomodoroPhase::LongBreak;
            if total < target {
                rt.confirmed_sec = total;
                rt.surface = WindowSurface::Rest;
                Some(format!("已恢复休息计时 · 剩余 {}", fmt_mm_ss(target - total)))
            } else {
                let title = resolve_task_title(conn, rt.current_task_id)?;
                let start_ms = rt.started_at_ms.unwrap_or(now_ms - rt.target_sec * 1000);
                repo::insert_session(
                    conn,
                    &NewSessionInput {
                        task_id: rt.current_task_id,
                        task_title_snapshot: &title,
                        kind: if was_long { "long_break" } else { "short_break" },
                        status: "completed",
                        source: "timer",
                        started_at: start_ms,
                        ended_at: (start_ms + rt.target_sec * 1000).min(now_ms),
                        target_sec: rt.target_sec,
                        actual_sec: rt.target_sec,
                        paused_sec: 0,
                        pause_count: 0,
                        pomo_credit: 0,
                        note: "",
                    },
                    now_ms,
                )?;
                if was_long {
                    rt.cycle_index = 0;
                }
                rt.last_break_kind = if was_long {
                    BreakKind::Long
                } else {
                    BreakKind::Short
                };
                rt.state = if delta_sec < BREAK_STALE_SEC {
                    PomodoroPhase::BreakDone
                } else {
                    PomodoroPhase::Idle
                };
                rt.surface = if rt.state == PomodoroPhase::BreakDone {
                    WindowSurface::Rest
                } else {
                    WindowSurface::Standard
                };
                rt.capsule_visible = true;
                rt.confirmed_sec = 0.0;
                rt.target_sec = (settings.focus_min as i64) * 60;
                rt.started_at_ms = None;
                Some("休息时间已结束，可随时开启下一轮".to_string())
            }
        }
        PomodoroPhase::Paused => Some("已恢复上次暂停中的专注".to_string()),
        PomodoroPhase::Idle | PomodoroPhase::BreakDone => None,
    };

    rt.task_paused_sec = if let Some(tid) = rt.current_task_id {
        repo::get_task_paused_sec(conn, tid)?.max(rt.paused_sec)
    } else {
        rt.paused_sec
    };
    repo::save_runtime_state(conn, &rt)?;
    tx.commit()?;
    Ok((rt, notice))
}

fn resolve_task_title(conn: &Connection, task_id: Option<i64>) -> Result<String, AppError> {
    if let Some(tid) = task_id {
        if let Some(t) = repo::get_task_by_id(conn, tid)? {
            return Ok(t.name);
        }
    }
    Ok("自由专注".to_string())
}
