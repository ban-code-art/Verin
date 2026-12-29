use std::collections::HashMap;

use chrono::{Datelike, Duration, Local, TimeZone, Weekday};
use rusqlite::{params, Connection, OptionalExtension};

use crate::domain::models::{
    AppSettings, BreakKind, DayTrendBar, FocusSession, LaterItem, PomodoroPhase, PreBreakSurface,
    RuntimeSnapshot, SessionPageDto, StatsSummary, TaskItem, TaskSubstep, WindowSurface,
};
use crate::infra::error::AppError;
use crate::window::spatial::SavedWindowPos;

pub fn local_stat_day_from_ms(utc_ms: i64) -> i32 {
    let dt = Local
        .timestamp_millis_opt(utc_ms)
        .single()
        .unwrap_or_else(Local::now);
    dt.year() * 10000 + (dt.month() as i32) * 100 + (dt.day() as i32)
}

fn weekday_zh(wd: Weekday) -> &'static str {
    match wd {
        Weekday::Sun => "日",
        Weekday::Mon => "一",
        Weekday::Tue => "二",
        Weekday::Wed => "三",
        Weekday::Thu => "四",
        Weekday::Fri => "五",
        Weekday::Sat => "六",
    }
}

/* ---------- Settings ---------- */

pub fn load_settings(conn: &Connection) -> Result<AppSettings, AppError> {
    let mut stmt = conn.prepare("SELECT key, value_json FROM app_settings")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;

    let mut map = serde_json::to_value(AppSettings::default())
        .map_err(|e| AppError::Internal(e.to_string()))?;
    if let Some(obj) = map.as_object_mut() {
        for row in rows {
            let (k, raw) = row?;
            if obj.contains_key(&k) {
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
                    obj.insert(k, parsed);
                }
            }
        }
    }
    let mut settings: AppSettings =
        serde_json::from_value(map).map_err(|e| AppError::Internal(e.to_string()))?;
    settings.clamp_in_place();
    Ok(settings)
}

pub fn save_settings(conn: &Connection, settings: &AppSettings, now_ms: i64) -> Result<(), AppError> {
    let val = serde_json::to_value(settings).map_err(|e| AppError::Internal(e.to_string()))?;
    let Some(obj) = val.as_object() else {
        return Ok(());
    };
    atomic(conn, || {
        let mut stmt = conn.prepare(
            "INSERT INTO app_settings (key, value_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
             WHERE app_settings.value_json IS NOT excluded.value_json",
        )?;
        for (k, v) in obj {
            let raw = serde_json::to_string(v).map_err(|e| AppError::Internal(e.to_string()))?;
            stmt.execute(params![k, raw, now_ms])?;
        }
        Ok(())
    })
}

/* ---------- Tasks & Substeps ---------- */

pub fn list_tasks(conn: &Connection) -> Result<Vec<TaskItem>, AppError> {
    let mut sub_stmt = conn.prepare(
        "SELECT id, task_id, text, done, sort_order FROM task_substeps ORDER BY sort_order ASC, id ASC",
    )?;
    let mut sub_map: HashMap<i64, Vec<TaskSubstep>> = HashMap::new();
    let sub_rows = sub_stmt.query_map([], |r| {
        Ok(TaskSubstep {
            id: r.get(0)?,
            task_id: r.get(1)?,
            text: r.get(2)?,
            done: r.get::<_, i32>(3)? != 0,
            sort_order: r.get(4)?,
        })
    })?;
    for s in sub_rows {
        let s = s?;
        sub_map.entry(s.task_id).or_default().push(s);
    }

    let mut stmt = conn.prepare(
        "SELECT id, name, note, sort_order, done, done_pomo, actual_sec, paused_sec, created_at, updated_at, completed_at
         FROM tasks ORDER BY done ASC, sort_order ASC, id DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        let id: i64 = r.get(0)?;
        Ok(TaskItem {
            id,
            name: r.get(1)?,
            note: r.get(2)?,
            sort_order: r.get(3)?,
            done: r.get::<_, i32>(4)? != 0,
            done_pomo: r.get(5)?,
            actual_sec: r.get(6)?,
            paused_sec: r.get::<_, f64>(7)?.max(0.0),
            created_at: r.get(8)?,
            updated_at: r.get(9)?,
            completed_at: r.get(10)?,
            subs: Vec::new(),
        })
    })?;

    let mut out = Vec::new();
    for item in rows {
        let mut item = item?;
        if let Some(subs) = sub_map.remove(&item.id) {
            item.subs = subs;
        }
        out.push(item);
    }
    Ok(out)
}

pub fn get_task_by_id(conn: &Connection, id: i64) -> Result<Option<TaskItem>, AppError> {
    let mut row = conn
        .query_row(
            "SELECT id, name, note, sort_order, done, done_pomo, actual_sec, paused_sec, created_at, updated_at, completed_at
             FROM tasks WHERE id = ?1",
            params![id],
            |r| {
                Ok(TaskItem {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    note: r.get(2)?,
                    sort_order: r.get(3)?,
                    done: r.get::<_, i32>(4)? != 0,
                    done_pomo: r.get(5)?,
                    actual_sec: r.get(6)?,
                    paused_sec: r.get::<_, f64>(7)?.max(0.0),
                    created_at: r.get(8)?,
                    updated_at: r.get(9)?,
                    completed_at: r.get(10)?,
                    subs: Vec::new(),
                })
            },
        )
        .optional()?;

    if let Some(ref mut task) = row {
        let mut stmt = conn.prepare(
            "SELECT id, task_id, text, done, sort_order FROM task_substeps WHERE task_id = ?1 ORDER BY sort_order ASC, id ASC",
        )?;
        let subs = stmt
            .query_map(params![id], |r| {
                Ok(TaskSubstep {
                    id: r.get(0)?,
                    task_id: r.get(1)?,
                    text: r.get(2)?,
                    done: r.get::<_, i32>(3)? != 0,
                    sort_order: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        task.subs = subs;
    }
    Ok(row)
}

pub fn first_open_task_id(conn: &Connection) -> Result<Option<i64>, AppError> {
    conn.query_row(
        "SELECT id FROM tasks WHERE done = 0 ORDER BY sort_order ASC, id DESC LIMIT 1",
        [],
        |r| r.get(0),
    )
    .optional()
    .map_err(Into::into)
}

pub fn first_open_task_id_excluding(
    conn: &Connection,
    exclude_id: i64,
) -> Result<Option<i64>, AppError> {
    conn.query_row(
        "SELECT id FROM tasks WHERE done = 0 AND id != ?1 ORDER BY sort_order ASC, id DESC LIMIT 1",
        params![exclude_id],
        |r| r.get(0),
    )
    .optional()
    .map_err(Into::into)
}

// Nested repository writes join the caller's transaction. Propagate errors to its owner.
fn atomic<T>(conn: &Connection, op: impl FnOnce() -> Result<T, AppError>) -> Result<T, AppError> {
    if !conn.is_autocommit() {
        return op();
    }
    let tx = conn.unchecked_transaction()?;
    let result = op()?;
    tx.commit()?;
    Ok(result)
}

pub fn create_task(
    conn: &Connection,
    name: &str,
    note: &str,
    sub_texts: &[String],
    now_ms: i64,
) -> Result<TaskItem, AppError> {
    atomic(conn, || {
        let trimmed = name.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 100 {
            return Err(AppError::Validation("任务名称需在 1–100 字之间".into()));
        }
        let trimmed_note = note.trim();
        if trimmed_note.chars().count() > 1000 {
            return Err(AppError::Validation("任务备注最多 1000 字".into()));
        }
        let mut clean_subs: Vec<&str> = Vec::new();
        for line in sub_texts {
            let t = line.trim();
            if t.is_empty() {
                continue;
            }
            if t.chars().count() > 200 {
                return Err(AppError::Validation("单条子步骤最多 200 字".into()));
            }
            clean_subs.push(t);
        }
        conn.execute(
            "INSERT INTO tasks (name, note, sort_order, done, done_pomo, actual_sec, created_at, updated_at, completed_at)
             VALUES (?1, ?2, 0, 0, 0, 0, ?3, ?3, NULL)",
            params![trimmed, trimmed_note, now_ms],
        )?;
        let id = conn.last_insert_rowid();
        for (idx, t) in clean_subs.iter().enumerate() {
            conn.execute(
                "INSERT INTO task_substeps (task_id, text, done, sort_order) VALUES (?1, ?2, 0, ?3)",
                params![id, t, idx as i32],
            )?;
        }
        get_task_by_id(conn, id)?
            .ok_or_else(|| AppError::Internal("newly created task not found".into()))
    })
}

pub fn update_task(
    conn: &Connection,
    id: i64,
    name: &str,
    note: &str,
    sub_texts: &[String],
    now_ms: i64,
) -> Result<TaskItem, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 100 {
        return Err(AppError::Validation("任务名称需在 1–100 字之间".into()));
    }
    let trimmed_note = note.trim();
    if trimmed_note.chars().count() > 1000 {
        return Err(AppError::Validation("任务备注最多 1000 字".into()));
    }
    let mut clean_subs: Vec<&str> = Vec::new();
    for line in sub_texts {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if t.chars().count() > 200 {
            return Err(AppError::Validation("单条子步骤最多 200 字".into()));
        }
        clean_subs.push(t);
    }
    let existing = get_task_by_id(conn, id)?
        .ok_or_else(|| AppError::NotFound(format!("task {id} not found")))?;
    if existing.name == trimmed
        && existing.note == trimmed_note
        && existing.subs.iter().map(|sub| sub.text.as_str()).eq(clean_subs.iter().copied())
    {
        return Ok(existing);
    }
    // Equal labels are distinct steps. Match occurrences in their original order.
    let mut progress: HashMap<String, Vec<bool>> = HashMap::new();
    for sub in existing.subs.into_iter().rev() {
        progress.entry(sub.text).or_default().push(sub.done);
    }

    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE tasks SET name = ?1, note = ?2, updated_at = ?3 WHERE id = ?4",
        params![trimmed, trimmed_note, now_ms, id],
    )?;
    tx.execute("DELETE FROM task_substeps WHERE task_id = ?1", params![id])?;
    for (idx, t) in clean_subs.iter().enumerate() {
        let done_flag = if progress.get_mut(*t).and_then(Vec::pop).unwrap_or(false) {
            1
        } else {
            0
        };
        tx.execute(
            "INSERT INTO task_substeps (task_id, text, done, sort_order) VALUES (?1, ?2, ?3, ?4)",
            params![id, t, done_flag, idx as i32],
        )?;
    }
    tx.commit()?;
    get_task_by_id(conn, id)?
        .ok_or_else(|| AppError::NotFound(format!("task {id} not found")))
}

pub fn set_task_done(conn: &Connection, id: i64, done: bool, now_ms: i64) -> Result<(), AppError> {
    let completed_at = if done { Some(now_ms) } else { None };
    let changed = conn.execute(
        "UPDATE tasks SET done = ?1, updated_at = ?2, completed_at = ?3 WHERE id = ?4 AND done != ?1",
        params![if done { 1 } else { 0 }, now_ms, completed_at, id],
    )?;
    if changed == 0 && get_task_by_id(conn, id)?.is_none() {
        return Err(AppError::NotFound(format!("task {id} not found")));
    }
    Ok(())
}

pub fn toggle_task_done(conn: &Connection, id: i64, now_ms: i64) -> Result<bool, AppError> {
    let cur: i32 = conn
        .query_row("SELECT done FROM tasks WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("task {id} not found")))?;
    let next = cur == 0;
    set_task_done(conn, id, next, now_ms)?;
    if !next {
        set_task_paused_sec(conn, id, 0.0)?;
    }
    Ok(next)
}

pub fn get_task_paused_sec(conn: &Connection, id: i64) -> Result<f64, AppError> {
    let val: Option<f64> = conn
        .query_row("SELECT paused_sec FROM tasks WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?;
    Ok(val.unwrap_or(0.0).max(0.0))
}

pub fn set_task_paused_sec(
    conn: &Connection,
    id: i64,
    paused_sec: f64,
) -> Result<(), AppError> {
    // A timer checkpoint is not a task edit. Avoid even firing UPDATE triggers
    // when the persisted pause counter is already current.
    conn.execute(
        "UPDATE tasks SET paused_sec = ?1 WHERE id = ?2 AND paused_sec IS NOT ?1",
        params![paused_sec.max(0.0), id],
    )?;
    Ok(())
}

pub fn rollback_session_slice(
    conn: &Connection,
    session_id: i64,
    task_id: i64,
    actual_sec: i64,
    now_ms: i64,
) -> Result<(), AppError> {
    atomic(conn, || {
        let removed = conn.execute("DELETE FROM focus_sessions WHERE id = ?1 AND task_id = ?2", params![session_id, task_id])?;
        if removed == 1 && actual_sec > 0 {
            conn.execute(
                "UPDATE tasks
                 SET actual_sec = MAX(0, actual_sec - ?1),
                     updated_at = ?2
                 WHERE id = ?3",
                params![actual_sec, now_ms, task_id],
            )?;
        }
        Ok(())
    })
}

pub fn toggle_substep(conn: &Connection, task_id: i64, sub_id: i64) -> Result<bool, AppError> {
    let cur: i32 = conn
        .query_row(
            "SELECT done FROM task_substeps WHERE id = ?1 AND task_id = ?2",
            params![sub_id, task_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("substep {sub_id} not found")))?;
    let next = cur == 0;
    conn.execute(
        "UPDATE task_substeps SET done = ?1 WHERE id = ?2",
        params![if next { 1 } else { 0 }, sub_id],
    )?;
    Ok(next)
}

pub fn delete_task(conn: &Connection, id: i64) -> Result<(), AppError> {
    conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn credit_task_focus(
    conn: &Connection,
    task_id: i64,
    pomo_credit: i32,
    actual_sec: i64,
    now_ms: i64,
) -> Result<(), AppError> {
    conn.execute(
        "UPDATE tasks
         SET done_pomo = done_pomo + ?1,
             actual_sec = actual_sec + ?2,
             updated_at = ?3
         WHERE id = ?4 AND (?1 > 0 OR ?2 > 0)",
        params![pomo_credit.max(0), actual_sec.max(0), now_ms, task_id],
    )?;
    Ok(())
}

/* ---------- Later Items ---------- */

pub fn list_later_items(conn: &Connection) -> Result<Vec<LaterItem>, AppError> {
    let mut stmt =
        conn.prepare("SELECT id, text, created_at FROM later_items ORDER BY created_at DESC, id DESC")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(LaterItem {
                id: r.get(0)?,
                text: r.get(1)?,
                created_at: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn add_later_item(conn: &Connection, text: &str, now_ms: i64) -> Result<LaterItem, AppError> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 100 {
        return Err(AppError::Validation("闪念内容需在 1–100 字之间".into()));
    }
    conn.execute(
        "INSERT INTO later_items (text, created_at) VALUES (?1, ?2)",
        params![trimmed, now_ms],
    )?;
    Ok(LaterItem {
        id: conn.last_insert_rowid(),
        text: trimmed.to_string(),
        created_at: now_ms,
    })
}

pub fn promote_later_to_task(conn: &Connection, id: i64, now_ms: i64) -> Result<TaskItem, AppError> {
    atomic(conn, || {
        let text: String = conn
            .query_row("SELECT text FROM later_items WHERE id = ?1", params![id], |r| r.get(0))
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("later item {id} not found")))?;
        let task = create_task(conn, &text, "", &[], now_ms)?;
        conn.execute("DELETE FROM later_items WHERE id = ?1", params![id])?;
        Ok(task)
    })
}

pub fn delete_later_item(conn: &Connection, id: i64) -> Result<(), AppError> {
    conn.execute("DELETE FROM later_items WHERE id = ?1", params![id])?;
    Ok(())
}

/* ---------- Focus Sessions & Stats ---------- */

pub struct NewSessionInput<'a> {
    pub task_id: Option<i64>,
    pub task_title_snapshot: &'a str,
    pub kind: &'a str,
    pub status: &'a str,
    pub source: &'a str,
    pub started_at: i64,
    pub ended_at: i64,
    pub target_sec: i64,
    pub actual_sec: i64,
    pub paused_sec: i64,
    pub pause_count: i32,
    pub pomo_credit: i32,
    pub note: &'a str,
}

pub fn insert_session(conn: &Connection, input: &NewSessionInput<'_>, now_ms: i64) -> Result<FocusSession, AppError> {
    atomic(conn, || {
        let stat_day = local_stat_day_from_ms(input.ended_at);
        conn.execute(
            "INSERT INTO focus_sessions (
                task_id, task_title_snapshot, kind, status, source, stat_day,
                started_at, ended_at, target_sec, actual_sec, paused_sec,
                pause_count, pomo_credit, note, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                input.task_id,
                input.task_title_snapshot,
                input.kind,
                input.status,
                input.source,
                stat_day,
                input.started_at,
                input.ended_at,
                input.target_sec.max(0),
                input.actual_sec.max(0),
                input.paused_sec.max(0),
                input.pause_count.max(0),
                input.pomo_credit.max(0),
                input.note.trim(),
                now_ms
            ],
        )?;
        let id = conn.last_insert_rowid();

        if let Some(tid) = input.task_id {
            if input.kind == "focus" && matches!(input.status, "completed" | "early_done") {
                credit_task_focus(conn, tid, input.pomo_credit, input.actual_sec, now_ms)?;
            }
        }

        Ok(FocusSession {
            id,
            task_id: input.task_id,
            task_title_snapshot: input.task_title_snapshot.to_string(),
            kind: input.kind.to_string(),
            status: input.status.to_string(),
            source: input.source.to_string(),
            stat_day,
            started_at: input.started_at,
            ended_at: input.ended_at,
            target_sec: input.target_sec.max(0),
            actual_sec: input.actual_sec.max(0),
            paused_sec: input.paused_sec.max(0),
            pause_count: input.pause_count.max(0),
            pomo_credit: input.pomo_credit.max(0),
            note: input.note.trim().to_string(),
        })
    })
}

pub const MAX_SESSION_NOTE_CHARS: usize = 200;

pub fn validate_session_note(note: &str) -> Result<String, AppError> {
    let trimmed = note.trim();
    if trimmed.chars().count() > MAX_SESSION_NOTE_CHARS {
        return Err(AppError::Validation(format!(
            "备注不能超过 {MAX_SESSION_NOTE_CHARS} 字"
        )));
    }
    Ok(trimmed.to_string())
}

fn map_session_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<FocusSession> {
    Ok(FocusSession {
        id: r.get(0)?,
        task_id: r.get(1)?,
        task_title_snapshot: r.get(2)?,
        kind: r.get(3)?,
        status: r.get(4)?,
        source: r.get(5)?,
        stat_day: r.get(6)?,
        started_at: r.get(7)?,
        ended_at: r.get(8)?,
        target_sec: r.get(9)?,
        actual_sec: r.get(10)?,
        paused_sec: r.get(11)?,
        pause_count: r.get(12)?,
        pomo_credit: r.get(13)?,
        note: r.get(14)?,
    })
}

pub fn list_focus_sessions(conn: &Connection, limit: i64) -> Result<Vec<FocusSession>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT id, task_id, task_title_snapshot, kind, status, source, stat_day,
                started_at, ended_at, target_sec, actual_sec, paused_sec,
                pause_count, pomo_credit, note
         FROM focus_sessions
         WHERE kind = 'focus'
         ORDER BY ended_at DESC, id DESC
         LIMIT ?1",
    )?;
    let rows = stmt
        .query_map(params![limit.max(1)], map_session_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn query_focus_sessions(
    conn: &Connection,
    limit: i64,
    offset: i64,
    filter: &str,
) -> Result<SessionPageDto, AppError> {
    let lim = limit.clamp(1, 200);
    let off = offset.max(0);
    let valid_only = filter == "valid";

    let total: i64 = if valid_only {
        conn.query_row(
            "SELECT COUNT(*) FROM focus_sessions
             WHERE kind = 'focus' AND status IN ('completed', 'early_done')",
            [],
            |r| r.get(0),
        )?
    } else {
        conn.query_row(
            "SELECT COUNT(*) FROM focus_sessions WHERE kind = 'focus'",
            [],
            |r| r.get(0),
        )?
    };

    let sql = if valid_only {
        "SELECT id, task_id, task_title_snapshot, kind, status, source, stat_day,
                started_at, ended_at, target_sec, actual_sec, paused_sec,
                pause_count, pomo_credit, note
         FROM focus_sessions
         WHERE kind = 'focus' AND status IN ('completed', 'early_done')
         ORDER BY ended_at DESC, id DESC
         LIMIT ?1 OFFSET ?2"
    } else {
        "SELECT id, task_id, task_title_snapshot, kind, status, source, stat_day,
                started_at, ended_at, target_sec, actual_sec, paused_sec,
                pause_count, pomo_credit, note
         FROM focus_sessions
         WHERE kind = 'focus'
         ORDER BY ended_at DESC, id DESC
         LIMIT ?1 OFFSET ?2"
    };
    let mut stmt = conn.prepare(sql)?;
    let items = stmt
        .query_map(params![lim, off], map_session_row)?
        .collect::<Result<Vec<_>, _>>()?;

    let mut day_totals: HashMap<i32, i64> = HashMap::new();
    for item in &items {
        day_totals.entry(item.stat_day).or_insert(0);
    }
    if !day_totals.is_empty() {
        let mut day_stmt = conn.prepare(
            "SELECT COALESCE(SUM(actual_sec), 0)
             FROM focus_sessions
             WHERE kind = 'focus'
               AND status IN ('completed', 'early_done')
               AND stat_day = ?1",
        )?;
        let keys: Vec<i32> = day_totals.keys().copied().collect();
        for day in keys {
            let sum: i64 = day_stmt.query_row(params![day], |r| r.get(0))?;
            day_totals.insert(day, sum.max(0));
        }
    }

    let has_more = off + (items.len() as i64) < total;
    Ok(SessionPageDto {
        items,
        total,
        has_more,
        day_totals,
    })
}

pub fn update_session_note(conn: &Connection, id: i64, note: &str) -> Result<(), AppError> {
    let trimmed = validate_session_note(note)?;
    let changed = conn.execute(
        "UPDATE focus_sessions SET note = ?1 WHERE id = ?2",
        params![trimmed, id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("session {id} not found")));
    }
    Ok(())
}

/// Deletes a session atomically, rolling back credited `done_pomo` & `actual_sec` on its bound task,
/// and returns the deleted snapshot to support lossless 4s undo.
pub fn delete_session(
    conn: &Connection,
    id: i64,
    now_ms: i64,
) -> Result<Option<FocusSession>, AppError> {
    let tx = conn.unchecked_transaction()?;
    let existing = tx
        .query_row(
            "SELECT id, task_id, task_title_snapshot, kind, status, source, stat_day,
                    started_at, ended_at, target_sec, actual_sec, paused_sec,
                    pause_count, pomo_credit, note
             FROM focus_sessions WHERE id = ?1",
            params![id],
            map_session_row,
        )
        .optional()?;

    let Some(session) = existing else {
        tx.commit()?;
        return Ok(None);
    };

    tx.execute("DELETE FROM focus_sessions WHERE id = ?1", params![id])?;

    if session.kind == "focus"
        && matches!(session.status.as_str(), "completed" | "early_done")
    {
        if let Some(tid) = session.task_id {
            tx.execute(
                "UPDATE tasks
                 SET done_pomo = MAX(0, done_pomo - ?1),
                     actual_sec = MAX(0, actual_sec - ?2),
                     updated_at = ?3
                 WHERE id = ?4",
                params![
                    session.pomo_credit.max(0),
                    session.actual_sec.max(0),
                    now_ms,
                    tid
                ],
            )?;
        }
    }

    tx.commit()?;
    Ok(Some(session))
}

/// Restores a previously deleted session with exact original timestamps, stat_day and task credits.
/// If the originally bound task was subsequently deleted, gracefully restores with `task_id = NULL`.
pub fn restore_session(
    conn: &Connection,
    session: &FocusSession,
    now_ms: i64,
) -> Result<FocusSession, AppError> {
    let tx = conn.unchecked_transaction()?;
    let resolved_task_id = if let Some(tid) = session.task_id {
        let exists: Option<i64> = tx
            .query_row("SELECT id FROM tasks WHERE id = ?1", params![tid], |r| {
                r.get(0)
            })
            .optional()?;
        exists
    } else {
        None
    };

    tx.execute(
        "INSERT INTO focus_sessions (
            task_id, task_title_snapshot, kind, status, source, stat_day,
            started_at, ended_at, target_sec, actual_sec, paused_sec,
            pause_count, pomo_credit, note, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            resolved_task_id,
            session.task_title_snapshot,
            session.kind,
            session.status,
            session.source,
            session.stat_day,
            session.started_at,
            session.ended_at,
            session.target_sec.max(0),
            session.actual_sec.max(0),
            session.paused_sec.max(0),
            session.pause_count.max(0),
            session.pomo_credit.max(0),
            session.note.trim(),
            now_ms
        ],
    )?;
    let new_id = tx.last_insert_rowid();

    if let Some(tid) = resolved_task_id {
        if session.kind == "focus"
            && matches!(session.status.as_str(), "completed" | "early_done")
        {
            tx.execute(
                "UPDATE tasks
                 SET done_pomo = done_pomo + ?1,
                     actual_sec = actual_sec + ?2,
                     updated_at = ?3
                 WHERE id = ?4",
                params![
                    session.pomo_credit.max(0),
                    session.actual_sec.max(0),
                    now_ms,
                    tid
                ],
            )?;
        }
    }

    tx.commit()?;
    let mut restored = session.clone();
    restored.id = new_id;
    restored.task_id = resolved_task_id;
    Ok(restored)
}

/// Computes 100% real statistics over rolling last 7 local calendar days (zero fake baselines).
pub fn get_stats_summary(conn: &Connection, now_ms: i64) -> Result<StatsSummary, AppError> {
    let today_dt = Local
        .timestamp_millis_opt(now_ms)
        .single()
        .unwrap_or_else(Local::now);
    let mut day_keys = Vec::with_capacity(7);
    let mut bars = Vec::with_capacity(7);

    for days_ago in (0..7).rev() {
        let d = today_dt - Duration::days(days_ago);
        let stat_day = d.year() * 10000 + (d.month() as i32) * 100 + (d.day() as i32);
        day_keys.push(stat_day);
        bars.push(DayTrendBar {
            stat_day,
            label: if days_ago == 0 {
                "今".to_string()
            } else {
                weekday_zh(d.weekday()).to_string()
            },
            pomos: 0,
            focus_sec: 0,
            valid_count: 0,
            is_today: days_ago == 0,
        });
    }

    let min_day = *day_keys.first().unwrap_or(&0);
    let today_day = *day_keys.last().unwrap_or(&0);

    let mut stmt = conn.prepare(
        "SELECT stat_day, status, actual_sec, pomo_credit
         FROM focus_sessions
         WHERE kind = 'focus' AND stat_day >= ?1",
    )?;
    let rows = stmt.query_map(params![min_day], |r| {
        Ok((
            r.get::<_, i32>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, i32>(3)?,
        ))
    })?;

    let mut today_sec: i64 = 0;
    let mut today_pomos: i32 = 0;
    let mut week_sec: i64 = 0;

    for row in rows {
        let (stat_day, status, actual_sec, pomo_credit) = row?;
        let is_valid = matches!(status.as_str(), "completed" | "early_done");
        if let Some(bar) = bars.iter_mut().find(|b| b.stat_day == stat_day) {
            bar.pomos += pomo_credit;
            if is_valid {
                week_sec += actual_sec;
                bar.focus_sec += actual_sec;
                bar.valid_count += 1;
            }
        }
        if stat_day == today_day {
            today_pomos += pomo_credit;
            if is_valid {
                today_sec += actual_sec;
            }
        }
    }

    Ok(StatsSummary {
        today_sec,
        today_pomos,
        week_sec,
        bars,
    })
}

/* ---------- Window Positions ---------- */

pub fn load_window_position(
    conn: &Connection,
    surface_key: &str,
) -> Result<Option<SavedWindowPos>, AppError> {
    conn.query_row(
        "SELECT x, y, monitor_id, work_sig, dpi_scale, is_custom FROM window_positions WHERE surface_key = ?1",
        params![surface_key],
        |r| {
            Ok(SavedWindowPos {
                x: r.get(0)?,
                y: r.get(1)?,
                monitor_id: r.get(2)?,
                work_sig: r.get(3)?,
                dpi_scale: r.get(4)?,
                is_custom: r.get::<_, i32>(5)? != 0,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

pub fn load_window_position_with_timestamp(
    conn: &Connection,
    surface_key: &str,
) -> Result<Option<(SavedWindowPos, i64)>, AppError> {
    conn.query_row(
        "SELECT x, y, monitor_id, work_sig, dpi_scale, is_custom, updated_at FROM window_positions WHERE surface_key = ?1",
        params![surface_key],
        |r| {
            Ok((
                SavedWindowPos {
                    x: r.get(0)?,
                    y: r.get(1)?,
                    monitor_id: r.get(2)?,
                    work_sig: r.get(3)?,
                    dpi_scale: r.get(4)?,
                    is_custom: r.get::<_, i32>(5)? != 0,
                },
                r.get::<_, i64>(6)?,
            ))
        },
    )
    .optional()
    .map_err(Into::into)
}

pub fn save_window_position(
    conn: &Connection,
    surface_key: &str,
    pos: &SavedWindowPos,
    now_ms: i64,
) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO window_positions (surface_key, x, y, monitor_id, work_sig, dpi_scale, is_custom, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(surface_key) DO UPDATE SET
           x = excluded.x,
           y = excluded.y,
           monitor_id = excluded.monitor_id,
           work_sig = excluded.work_sig,
           dpi_scale = excluded.dpi_scale,
           is_custom = excluded.is_custom,
           updated_at = excluded.updated_at",
        params![
            surface_key,
            pos.x,
            pos.y,
            pos.monitor_id,
            pos.work_sig,
            pos.dpi_scale,
            if pos.is_custom { 1 } else { 0 },
            now_ms
        ],
    )?;
    Ok(())
}

pub fn clear_window_positions(conn: &Connection) -> Result<(), AppError> {
    conn.execute("DELETE FROM window_positions", [])?;
    Ok(())
}

/* ---------- Runtime State Singleton ---------- */

pub fn load_runtime_state(conn: &Connection, default_focus_min: i32, now_ms: i64) -> Result<RuntimeSnapshot, AppError> {
    let row = conn
        .query_row(
            "SELECT state, surface, capsule_visible, pre_break_surface, current_task_id,
                    cycle_index, phase_token, completed_token, target_sec, confirmed_sec,
                    segment_confirmed_sec, paused_sec, pause_count, started_at_ms,
                    segment_started_at_ms, last_checkpoint_ms, last_break_kind
             FROM runtime_state WHERE id = 1",
            [],
            |r| {
                Ok(RuntimeSnapshot {
                    state: PomodoroPhase::from_db(&r.get::<_, String>(0)?),
                    surface: WindowSurface::from_db(&r.get::<_, String>(1)?),
                    capsule_visible: r.get::<_, i32>(2)? != 0,
                    pre_break_surface: PreBreakSurface::from_db(&r.get::<_, String>(3)?),
                    current_task_id: r.get(4)?,
                    cycle_index: r.get(5)?,
                    phase_token: r.get(6)?,
                    completed_token: r.get(7)?,
                    target_sec: r.get(8)?,
                    confirmed_sec: r.get(9)?,
                    segment_confirmed_sec: r.get::<_, f64>(10)?.max(0.0),
                    paused_sec: r.get(11)?,
                    task_paused_sec: 0.0,
                    pause_count: r.get(12)?,
                    started_at_ms: r.get(13)?,
                    segment_started_at_ms: r.get(14)?,
                    last_checkpoint_ms: r.get(15)?,
                    last_break_kind: BreakKind::from_db(&r.get::<_, String>(16)?),
                })
            },
        )
        .optional()?;

    let mut rt = row.unwrap_or_else(|| RuntimeSnapshot::idle(now_ms, default_focus_min));
    rt.task_paused_sec = if let Some(tid) = rt.current_task_id {
        get_task_paused_sec(conn, tid)?.max(rt.paused_sec)
    } else {
        rt.paused_sec
    };
    Ok(rt)
}

pub fn save_runtime_state(conn: &Connection, rt: &RuntimeSnapshot) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO runtime_state (
            id, state, surface, capsule_visible, pre_break_surface, current_task_id,
            cycle_index, phase_token, completed_token, target_sec, confirmed_sec,
            segment_confirmed_sec, paused_sec, pause_count, started_at_ms,
            segment_started_at_ms, last_checkpoint_ms, last_break_kind
         ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
         ON CONFLICT(id) DO UPDATE SET
            state = excluded.state,
            surface = excluded.surface,
            capsule_visible = excluded.capsule_visible,
            pre_break_surface = excluded.pre_break_surface,
            current_task_id = excluded.current_task_id,
            cycle_index = excluded.cycle_index,
            phase_token = excluded.phase_token,
            completed_token = excluded.completed_token,
            target_sec = excluded.target_sec,
            confirmed_sec = excluded.confirmed_sec,
            segment_confirmed_sec = excluded.segment_confirmed_sec,
            paused_sec = excluded.paused_sec,
            pause_count = excluded.pause_count,
            started_at_ms = excluded.started_at_ms,
            segment_started_at_ms = excluded.segment_started_at_ms,
            last_checkpoint_ms = excluded.last_checkpoint_ms,
            last_break_kind = excluded.last_break_kind",
        params![
            rt.state.as_str(),
            rt.surface.as_str(),
            if rt.capsule_visible { 1 } else { 0 },
            rt.pre_break_surface.as_str(),
            rt.current_task_id,
            rt.cycle_index.max(0),
            rt.phase_token,
            rt.completed_token,
            rt.target_sec.max(60),
            rt.confirmed_sec.max(0.0),
            rt.segment_confirmed_sec.max(0.0),
            rt.paused_sec.max(0.0),
            rt.pause_count.max(0),
            rt.started_at_ms,
            rt.segment_started_at_ms,
            rt.last_checkpoint_ms,
            rt.last_break_kind.as_str()
        ],
    )?;
    Ok(())
}
