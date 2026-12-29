use std::sync::Arc;

use rusqlite::Connection;

use crate::domain::clock::ClockSource;
use crate::domain::models::{
    AppSettings, BreakKind, FinishRequestOutcome, PomodoroPhase, PreBreakSurface,
    QuickCompleteOutcome, ResetRoundOutcome, RuntimeSnapshot, WindowSurface,
    EARLY_FINISH_THRESHOLD_SEC, FOCUS_MAX_LIMIT, MAX_BREAK_MINUTES,
};
use crate::infra::error::AppError;
use crate::storage::repo::{self, NewSessionInput};

/// Sleep durations above 15 minutes while PAUSED are excluded from pause stagnation accumulation.
pub const SLEEP_PAUSE_IGNORE_THRESHOLD_SEC: f64 = 900.0;
/// Minimum elapsed seconds on a crossed-off task mid-round to persist a dedicated segment record.
const MIN_SEGMENT_RECORD_SEC: f64 = 60.0;
/// Remaining focus threshold below which `↺ 重置新轮` gently highlights after a mid-round switch.
const LOW_REMAINING_HINT_SEC: f64 = 180.0;

#[derive(Debug, Clone)]
struct QuickCompleteUndo {
    task_id: i64,
    previous_phase: PomodoroPhase,
    previous_surface: WindowSurface,
    previous_confirmed_sec: f64,
    previous_segment_confirmed_sec: f64,
    previous_segment_started_at_ms: Option<i64>,
    previous_paused_sec: f64,
    previous_task_paused_sec: f64,
    previous_pause_count: i32,
    previous_target_sec: i64,
    previous_started_at_ms: Option<i64>,
    slice_session_id: Option<i64>,
    slice_actual_sec: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FinishChoice {
    Overlearn,
    EarlyBreak,
    EarlyIdle,
}

#[derive(Debug, Clone, PartialEq)]
pub enum TickEffect {
    None,
    SleepIgnoredWhilePaused,
    FocusCompleted {
        break_kind: BreakKind,
        pre_break_surface: PreBreakSurface,
        auto_enter_break: bool,
    },
    BreakEnded {
        was_long: bool,
        auto_start_focus: bool,
        pre_break_surface: PreBreakSurface,
    },
}

#[derive(Clone)]
pub struct PomodoroEngine {
    pub settings: AppSettings,
    pub runtime: RuntimeSnapshot,
    clock: Arc<dyn ClockSource>,
    seg_mono_origin: f64,
    seg_base_confirmed: f64,
    seg_base_paused: f64,
    seg_base_task_paused: f64,
    last_undo: Option<QuickCompleteUndo>,
}

impl PomodoroEngine {
    pub fn new(settings: AppSettings, runtime: RuntimeSnapshot, clock: Arc<dyn ClockSource>) -> Self {
        let now_mono = clock.mono_secs();
        let base_c = runtime.confirmed_sec;
        let base_p = runtime.paused_sec;
        let base_tp = runtime.task_paused_sec;
        Self {
            settings,
            runtime,
            clock,
            seg_mono_origin: now_mono,
            seg_base_confirmed: base_c,
            seg_base_paused: base_p,
            seg_base_task_paused: base_tp,
            last_undo: None,
        }
    }

    /// Publish timer, undo and clock changes only after all related writes commit.
    /// Nested transitions run against the outer transition's staged engine.
    pub fn transaction<T>(
        &mut self,
        conn: &Connection,
        op: impl FnOnce(&mut Self, &Connection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        if !conn.is_autocommit() {
            return op(self, conn);
        }
        let tx = conn.unchecked_transaction()?;
        let mut staged = self.clone();
        let result = op(&mut staged, &tx)?;
        tx.commit()?;
        *self = staged;
        Ok(result)
    }

    fn reset_mono_anchor(&mut self) {
        self.seg_mono_origin = self.clock.mono_secs();
        self.seg_base_confirmed = self.runtime.confirmed_sec;
        self.seg_base_paused = self.runtime.paused_sec;
        self.seg_base_task_paused = self.runtime.task_paused_sec;
    }

    pub fn clear_undo(&mut self) {
        self.last_undo = None;
    }

    pub fn persist_current_task_pause(&self, conn: &Connection) -> Result<(), AppError> {
        if let Some(tid) = self.runtime.current_task_id {
            repo::set_task_paused_sec(
                conn,
                tid,
                self.runtime.task_paused_sec.max(0.0),
                self.clock.wall_ms(),
            )?;
        }
        Ok(())
    }

    pub fn sync_current_task_pause(&mut self, conn: &Connection) -> Result<(), AppError> {
        self.runtime.task_paused_sec = if let Some(tid) = self.runtime.current_task_id {
            repo::get_task_paused_sec(conn, tid)?
        } else if self.runtime.state.is_active_focus() {
            self.runtime.paused_sec
        } else {
            0.0
        };
        self.seg_base_task_paused = self.runtime.task_paused_sec;
        Ok(())
    }

    /// Synchronizes live `confirmed_sec` / `paused_sec` / `task_paused_sec` strictly from the monotonic clock
    /// (100% immune to manual OS clock adjustments).
    pub fn sync_monotonic(&mut self) {
        let elapsed_seg = (self.clock.mono_secs() - self.seg_mono_origin).max(0.0);
        if self.runtime.state.is_ticking() {
            self.runtime.confirmed_sec = self.seg_base_confirmed + elapsed_seg;
        } else if self.runtime.state == PomodoroPhase::Paused {
            self.runtime.paused_sec = self.seg_base_paused + elapsed_seg;
            self.runtime.task_paused_sec = self.seg_base_task_paused + elapsed_seg;
        }
    }

    /// Returns a live monotonic-adjusted copy of `runtime` without mutating engine state.
    pub fn synced_runtime_snapshot(&self) -> RuntimeSnapshot {
        let mut snap = self.runtime.clone();
        let elapsed_seg = (self.clock.mono_secs() - self.seg_mono_origin).max(0.0);
        if snap.state.is_ticking() {
            snap.confirmed_sec = self.seg_base_confirmed + elapsed_seg;
        } else if snap.state == PomodoroPhase::Paused {
            snap.paused_sec = self.seg_base_paused + elapsed_seg;
            snap.task_paused_sec = self.seg_base_task_paused + elapsed_seg;
        }
        snap
    }

    /// Advances the engine on tick; settles natural focus/break completion idempotently.
    pub fn tick(&mut self, conn: &Connection) -> Result<TickEffect, AppError> {
        self.sync_monotonic();
        let target = self.runtime.target_sec.max(60) as f64;
        if self.runtime.state.is_ticking() && self.runtime.confirmed_sec >= target {
            self.runtime.confirmed_sec = target;
            if matches!(
                self.runtime.state,
                PomodoroPhase::Focusing | PomodoroPhase::Overlearning
            ) {
                return self.transaction(conn, Self::complete_focus_naturally);
            } else {
                return self.transaction(conn, Self::complete_break_naturally);
            }
        }
        Ok(TickEffect::None)
    }

    /// Called on Win32 `WM_POWERBROADCAST (PBT_APMRESUMEAUTOMATIC)`:
    /// reconciles wall-clock time elapsed during OS sleep/hibernate.
    /// Long OS sleep (> 15 min) while PAUSED is NOT piled onto pause stagnation.
    pub fn on_system_resume(&mut self, conn: &Connection) -> Result<TickEffect, AppError> {
        self.transaction(conn, Self::on_system_resume_inner)
    }

    fn on_system_resume_inner(&mut self, conn: &Connection) -> Result<TickEffect, AppError> {
        let now_ms = self.clock.wall_ms();
        let wall_delta = ((now_ms - self.runtime.last_checkpoint_ms).max(0) as f64) / 1000.0;
        let mono_delta = (self.clock.mono_secs() - self.seg_mono_origin).max(0.0);
        let effective_delta = wall_delta.max(mono_delta);

        let mut sleep_ignored_paused = false;
        if self.runtime.state.is_ticking() {
            self.runtime.confirmed_sec = self.seg_base_confirmed + effective_delta;
        } else if self.runtime.state == PomodoroPhase::Paused {
            if effective_delta > SLEEP_PAUSE_IGNORE_THRESHOLD_SEC {
                sleep_ignored_paused = true;
            } else {
                self.runtime.paused_sec = self.seg_base_paused + effective_delta;
                self.runtime.task_paused_sec = self.seg_base_task_paused + effective_delta;
            }
        }
        self.runtime.last_checkpoint_ms = now_ms;
        self.reset_mono_anchor();
        self.persist_current_task_pause(conn)?;

        let target = self.runtime.target_sec.max(60) as f64;
        if self.runtime.state.is_ticking() && self.runtime.confirmed_sec >= target {
            self.runtime.confirmed_sec = target;
            if matches!(
                self.runtime.state,
                PomodoroPhase::Focusing | PomodoroPhase::Overlearning
            ) {
                return self.complete_focus_naturally(conn);
            } else {
                return self.complete_break_naturally(conn);
            }
        }

        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(if sleep_ignored_paused {
            TickEffect::SleepIgnoredWhilePaused
        } else {
            TickEffect::None
        })
    }

    pub fn checkpoint(&mut self, conn: &Connection) -> Result<(), AppError> {
        self.transaction(conn, Self::checkpoint_inner)
    }

    fn checkpoint_inner(&mut self, conn: &Connection) -> Result<(), AppError> {
        self.sync_monotonic();
        self.runtime.last_checkpoint_ms = self.clock.wall_ms();
        self.reset_mono_anchor();
        self.persist_current_task_pause(conn)?;
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(())
    }

    pub fn start_focus(
        &mut self,
        conn: &Connection,
        task_id: Option<Option<i64>>,
    ) -> Result<(), AppError> {
        if self.runtime.state != PomodoroPhase::Idle {
            return Err(AppError::InvalidState("当前已有计时，请先结束本轮".into()));
        }
        self.transaction(conn, |engine, conn| engine.start_focus_inner(conn, task_id))
    }

    fn start_focus_inner(
        &mut self,
        conn: &Connection,
        task_id: Option<Option<i64>>,
    ) -> Result<(), AppError> {
        let now_ms = self.clock.wall_ms();
        self.clear_undo();
        if let Some(tid_opt) = task_id {
            self.persist_current_task_pause(conn)?;
            self.runtime.current_task_id = tid_opt;
        }
        self.settings.clamp_in_place();
        self.runtime.state = PomodoroPhase::Focusing;
        self.runtime.phase_token += 1;
        self.runtime.target_sec = (self.settings.focus_min as i64) * 60;
        self.runtime.confirmed_sec = 0.0;
        self.runtime.segment_confirmed_sec = 0.0;
        self.runtime.paused_sec = 0.0;
        self.runtime.pause_count = 0;
        self.runtime.started_at_ms = Some(now_ms);
        self.runtime.segment_started_at_ms = Some(now_ms);
        self.runtime.last_checkpoint_ms = now_ms;
        self.runtime.surface = if self.settings.auto_capsule {
            WindowSurface::Capsule
        } else {
            WindowSurface::Standard
        };
        self.runtime.capsule_visible = true;
        self.sync_current_task_pause(conn)?;
        self.reset_mono_anchor();
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(())
    }

    pub fn pause_focus(&mut self, conn: &Connection) -> Result<(), AppError> {
        self.transaction(conn, Self::pause_focus_inner)
    }

    fn pause_focus_inner(&mut self, conn: &Connection) -> Result<(), AppError> {
        if self.runtime.state == PomodoroPhase::Overlearning {
            return Err(AppError::InvalidState(
                "复盘收尾阶段不可暂停，可直接结束复盘".into(),
            ));
        }
        if self.runtime.state != PomodoroPhase::Focusing {
            return Err(AppError::InvalidState("当前不在专注进行中".into()));
        }
        if self.settings.strict_mode {
            return Err(AppError::InvalidState(
                "当前为严格模式，不可暂停（可在设置中切回温和模式）".into(),
            ));
        }
        self.sync_monotonic();
        self.clear_undo();
        self.runtime.state = PomodoroPhase::Paused;
        self.runtime.pause_count += 1;
        self.runtime.last_checkpoint_ms = self.clock.wall_ms();
        self.reset_mono_anchor();
        self.persist_current_task_pause(conn)?;
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(())
    }

    pub fn resume_focus(&mut self, conn: &Connection) -> Result<(), AppError> {
        self.transaction(conn, Self::resume_focus_inner)
    }

    fn resume_focus_inner(&mut self, conn: &Connection) -> Result<(), AppError> {
        if self.runtime.state != PomodoroPhase::Paused {
            return Err(AppError::InvalidState("当前未处于暂停态".into()));
        }
        self.sync_monotonic();
        self.clear_undo();
        self.runtime.state = PomodoroPhase::Focusing;
        self.runtime.last_checkpoint_ms = self.clock.wall_ms();
        self.reset_mono_anchor();
        self.persist_current_task_pause(conn)?;
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(())
    }

    pub fn select_current_task(
        &mut self,
        conn: &Connection,
        task_id: Option<i64>,
    ) -> Result<(), AppError> {
        self.transaction(conn, |engine, conn| engine.select_current_task_inner(conn, task_id))
    }

    fn select_current_task_inner(
        &mut self,
        conn: &Connection,
        task_id: Option<i64>,
    ) -> Result<(), AppError> {
        self.sync_monotonic();
        self.clear_undo();
        let now_ms = self.clock.wall_ms();
        self.persist_current_task_pause(conn)?;

        if self.runtime.current_task_id != task_id
            && matches!(self.runtime.state, PomodoroPhase::Focusing | PomodoroPhase::Paused)
        {
            let seg_elapsed =
                (self.runtime.confirmed_sec - self.runtime.segment_confirmed_sec).max(0.0);
            if seg_elapsed >= MIN_SEGMENT_RECORD_SEC {
                let title = self.resolve_current_task_title(conn)?;
                let actual = seg_elapsed.floor() as i64;
                let start_ms = self
                    .runtime
                    .segment_started_at_ms
                    .or(self.runtime.started_at_ms)
                    .unwrap_or(now_ms - actual * 1000);
                repo::insert_session(
                    conn,
                    &NewSessionInput {
                        task_id: self.runtime.current_task_id,
                        task_title_snapshot: &title,
                        kind: "focus",
                        status: "early_done",
                        source: "timer",
                        started_at: start_ms,
                        ended_at: now_ms,
                        target_sec: self.runtime.target_sec,
                        actual_sec: actual,
                        paused_sec: self.runtime.paused_sec.round() as i64,
                        pause_count: self.runtime.pause_count,
                        pomo_credit: 0,
                        note: "",
                    },
                    now_ms,
                )?;
                self.runtime.segment_confirmed_sec = self.runtime.confirmed_sec;
                self.runtime.segment_started_at_ms = Some(now_ms);
                self.runtime.paused_sec = 0.0;
                self.runtime.pause_count = 0;
            }
        }

        self.runtime.current_task_id = task_id;
        self.sync_current_task_pause(conn)?;
        self.reset_mono_anchor();
        self.runtime.last_checkpoint_ms = now_ms;
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(())
    }

    /// Home quick strike-off (`✓`): crosses off current task, rotates to next open task,
    /// performs segmented accounting without double-counting, and saves a lossless 4s undo snapshot.
    pub fn complete_current_task_quick(
        &mut self,
        conn: &Connection,
    ) -> Result<QuickCompleteOutcome, AppError> {
        self.transaction(conn, Self::complete_current_task_quick_inner)
    }

    fn complete_current_task_quick_inner(
        &mut self,
        conn: &Connection,
    ) -> Result<QuickCompleteOutcome, AppError> {
        let Some(tid) = self.runtime.current_task_id else {
            return Err(AppError::InvalidState("当前为自由专注，暂无可划掉的任务".into()));
        };
        if !matches!(
            self.runtime.state,
            PomodoroPhase::Idle | PomodoroPhase::Focusing | PomodoroPhase::Paused
        ) {
            return Err(AppError::InvalidState("当前状态不可直接划掉任务".into()));
        }

        self.sync_monotonic();
        let now_ms = self.clock.wall_ms();
        self.persist_current_task_pause(conn)?;

        let task_name = repo::get_task_by_id(conn, tid)?
            .map(|t| t.name)
            .ok_or_else(|| AppError::NotFound(format!("task {tid} not found")))?;

        let prev_phase = self.runtime.state;
        let prev_surface = self.runtime.surface;
        let prev_confirmed = self.runtime.confirmed_sec;
        let prev_seg_confirmed = self.runtime.segment_confirmed_sec;
        let prev_seg_started = self.runtime.segment_started_at_ms;
        let prev_paused = self.runtime.paused_sec;
        let prev_task_paused = self.runtime.task_paused_sec;
        let prev_pause_count = self.runtime.pause_count;
        let prev_target = self.runtime.target_sec;
        let prev_started = self.runtime.started_at_ms;

        repo::set_task_done(conn, tid, true, now_ms)?;

        let mut slice_session_id: Option<i64> = None;
        let mut slice_actual_sec: i64 = 0;

        if matches!(prev_phase, PomodoroPhase::Focusing | PomodoroPhase::Paused) {
            let seg_elapsed = (prev_confirmed - prev_seg_confirmed).max(0.0);
            if seg_elapsed >= MIN_SEGMENT_RECORD_SEC {
                let actual = seg_elapsed.floor() as i64;
                let start_ms = prev_seg_started
                    .or(prev_started)
                    .unwrap_or(now_ms - actual * 1000);
                let inserted = repo::insert_session(
                    conn,
                    &NewSessionInput {
                        task_id: Some(tid),
                        task_title_snapshot: &task_name,
                        kind: "focus",
                        status: "early_done",
                        source: "timer",
                        started_at: start_ms,
                        ended_at: now_ms,
                        target_sec: prev_target,
                        actual_sec: actual,
                        paused_sec: prev_paused.round() as i64,
                        pause_count: prev_pause_count,
                        pomo_credit: 0,
                        note: "",
                    },
                    now_ms,
                )?;
                slice_session_id = Some(inserted.id);
                slice_actual_sec = actual;
            }
        }

        let next_task_id = repo::first_open_task_id(conn)?;
        self.runtime.current_task_id = next_task_id;

        let mut exited_pause = false;
        let mut low_remaining = false;

        match prev_phase {
            PomodoroPhase::Idle => {
                self.sync_current_task_pause(conn)?;
                self.runtime.last_checkpoint_ms = now_ms;
                self.reset_mono_anchor();
                repo::save_runtime_state(conn, &self.runtime)?;
            }
            PomodoroPhase::Focusing => {
                self.runtime.segment_confirmed_sec = self.runtime.confirmed_sec;
                self.runtime.segment_started_at_ms = Some(now_ms);
                self.runtime.paused_sec = 0.0;
                self.runtime.pause_count = 0;
                self.sync_current_task_pause(conn)?;
                self.runtime.last_checkpoint_ms = now_ms;
                self.reset_mono_anchor();
                let rem = (self.runtime.target_sec as f64 - self.runtime.confirmed_sec).max(0.0);
                low_remaining = rem < LOW_REMAINING_HINT_SEC;
                repo::save_runtime_state(conn, &self.runtime)?;
            }
            PomodoroPhase::Paused => {
                exited_pause = true;
                self.reset_to_idle(conn, now_ms)?;
            }
            _ => {}
        }

        self.last_undo = Some(QuickCompleteUndo {
            task_id: tid,
            previous_phase: prev_phase,
            previous_surface: prev_surface,
            previous_confirmed_sec: prev_confirmed,
            previous_segment_confirmed_sec: prev_seg_confirmed,
            previous_segment_started_at_ms: prev_seg_started,
            previous_paused_sec: prev_paused,
            previous_task_paused_sec: prev_task_paused,
            previous_pause_count: prev_pause_count,
            previous_target_sec: prev_target,
            previous_started_at_ms: prev_started,
            slice_session_id,
            slice_actual_sec,
        });

        Ok(QuickCompleteOutcome {
            completed_task_id: tid,
            completed_task_name: task_name,
            next_task_id,
            exited_pause,
            low_remaining,
            can_undo: true,
        })
    }

    /// Losslessly restores the most recent quick strike-off (including any focus slice & pause state).
    pub fn undo_quick_complete(&mut self, conn: &Connection) -> Result<bool, AppError> {
        self.transaction(conn, Self::undo_quick_complete_inner)
    }

    fn undo_quick_complete_inner(&mut self, conn: &Connection) -> Result<bool, AppError> {
        let Some(undo) = self.last_undo.take() else {
            return Ok(false);
        };
        let now_ms = self.clock.wall_ms();
        self.sync_monotonic();

        if repo::get_task_by_id(conn, undo.task_id)?.is_none() {
            return Ok(false);
        }

        repo::set_task_done(conn, undo.task_id, false, now_ms)?;
        repo::set_task_paused_sec(conn, undo.task_id, undo.previous_task_paused_sec, now_ms)?;

        if let Some(sid) = undo.slice_session_id {
            repo::rollback_session_slice(conn, sid, undo.task_id, undo.slice_actual_sec, now_ms)?;
        }

        self.runtime.current_task_id = Some(undo.task_id);
        self.runtime.task_paused_sec = undo.previous_task_paused_sec;

        match undo.previous_phase {
            PomodoroPhase::Focusing => {
                if self.runtime.state == PomodoroPhase::Focusing {
                    self.runtime.segment_confirmed_sec = undo.previous_segment_confirmed_sec;
                    self.runtime.segment_started_at_ms = undo.previous_segment_started_at_ms;
                    self.runtime.paused_sec = undo.previous_paused_sec;
                    self.runtime.pause_count = undo.previous_pause_count;
                }
            }
            PomodoroPhase::Paused => {
                if self.runtime.state == PomodoroPhase::Idle {
                    self.runtime.state = PomodoroPhase::Paused;
                    self.runtime.surface = undo.previous_surface;
                    self.runtime.confirmed_sec = undo.previous_confirmed_sec;
                    self.runtime.segment_confirmed_sec = undo.previous_segment_confirmed_sec;
                    self.runtime.segment_started_at_ms = undo.previous_segment_started_at_ms;
                    self.runtime.paused_sec = undo.previous_paused_sec;
                    self.runtime.pause_count = undo.previous_pause_count;
                    self.runtime.target_sec = undo.previous_target_sec;
                    self.runtime.started_at_ms = undo.previous_started_at_ms;
                }
            }
            PomodoroPhase::Idle => {}
            _ => {}
        }

        self.runtime.last_checkpoint_ms = now_ms;
        self.reset_mono_anchor();
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(true)
    }

    /// One-click `↺ 重置新轮`: returns cleanly to IDLE vernier dial without a blocking modal.
    /// Preserves the current segment as `early_done` if >= 5m, otherwise discards warm-up cleanly.
    pub fn reset_active_round(&mut self, conn: &Connection) -> Result<ResetRoundOutcome, AppError> {
        self.transaction(conn, Self::reset_active_round_inner)
    }

    fn reset_active_round_inner(&mut self, conn: &Connection) -> Result<ResetRoundOutcome, AppError> {
        if !matches!(self.runtime.state, PomodoroPhase::Focusing | PomodoroPhase::Paused) {
            return Err(AppError::InvalidState("仅专注中或暂停态可重置新轮".into()));
        }
        self.sync_monotonic();
        self.clear_undo();
        let now_ms = self.clock.wall_ms();
        self.persist_current_task_pause(conn)?;

        let seg_elapsed = (self.runtime.confirmed_sec - self.runtime.segment_confirmed_sec).max(0.0);
        let mut preserved_min = 0;

        if seg_elapsed >= EARLY_FINISH_THRESHOLD_SEC {
            let title = self.resolve_current_task_title(conn)?;
            let actual = seg_elapsed.floor() as i64;
            let start_ms = self
                .runtime
                .segment_started_at_ms
                .or(self.runtime.started_at_ms)
                .unwrap_or(now_ms - actual * 1000);
            repo::insert_session(
                conn,
                &NewSessionInput {
                    task_id: self.runtime.current_task_id,
                    task_title_snapshot: &title,
                    kind: "focus",
                    status: "early_done",
                    source: "timer",
                    started_at: start_ms,
                    ended_at: now_ms,
                    target_sec: self.runtime.target_sec,
                    actual_sec: actual,
                    paused_sec: self.runtime.paused_sec.round() as i64,
                    pause_count: self.runtime.pause_count,
                    pomo_credit: 0,
                    note: "",
                },
                now_ms,
            )?;
            preserved_min = (seg_elapsed / 60.0).round().max(1.0) as i32;
        }

        self.reset_to_idle(conn, now_ms)?;
        Ok(ResetRoundOutcome { preserved_min })
    }

    /// Mid-focus duration adjustment (`±5m`): modifies active `target_sec` ONLY, never mutates default `settings.focus_min`.
    pub fn adjust_active_focus(&mut self, conn: &Connection, delta_min: i32) -> Result<i32, AppError> {
        self.transaction(conn, |engine, conn| engine.adjust_active_focus_inner(conn, delta_min))
    }

    fn adjust_active_focus_inner(&mut self, conn: &Connection, delta_min: i32) -> Result<i32, AppError> {
        if !matches!(self.runtime.state, PomodoroPhase::Focusing | PomodoroPhase::Paused) {
            return Err(AppError::InvalidState("仅专注中或暂停态可调整时长".into()));
        }
        self.sync_monotonic();
        let min_allowed = (((self.runtime.confirmed_sec + 30.0) / 60.0).ceil() as i32).max(5);
        let cur_min = ((self.runtime.target_sec as f64) / 60.0).round() as i32;
        if min_allowed > FOCUS_MAX_LIMIT || (delta_min <= 0 && min_allowed >= cur_min) {
            return Err(AppError::Validation("剩余时长不足，无法调整".into()));
        }
        let next_min = cur_min.saturating_add(delta_min).clamp(min_allowed, FOCUS_MAX_LIMIT);
        if next_min == cur_min {
            return Err(AppError::Validation(if delta_min > 0 {
                format!("已达单次最长专注 {FOCUS_MAX_LIMIT} 分钟")
            } else {
                format!("不可短于已专注进度（至少 {min_allowed} 分钟）")
            }));
        }
        self.runtime.target_sec = (next_min as i64) * 60;
        self.runtime.last_checkpoint_ms = self.clock.wall_ms();
        self.reset_mono_anchor();
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(next_min)
    }

    /// Authoritative 5-minute threshold check on early finish.
    pub fn request_finish_focus(&mut self, conn: &Connection) -> Result<FinishRequestOutcome, AppError> {
        self.transaction(conn, Self::request_finish_focus_inner)
    }

    fn request_finish_focus_inner(&mut self, conn: &Connection) -> Result<FinishRequestOutcome, AppError> {
        if !self.runtime.state.is_active_focus() {
            return Err(AppError::InvalidState("当前无进行中的专注".into()));
        }
        self.sync_monotonic();
        let elapsed = self.runtime.confirmed_sec;
        if elapsed < EARLY_FINISH_THRESHOLD_SEC {
            let now_ms = self.clock.wall_ms();
            self.clear_undo();
            self.persist_current_task_pause(conn)?;
            let title = self.resolve_current_task_title(conn)?;
            if let Some(tid) = self.runtime.current_task_id {
                repo::set_task_done(conn, tid, true, now_ms)?;
            }
            let seg_elapsed = (elapsed - self.runtime.segment_confirmed_sec).max(0.0);
            let start_ms = self
                .runtime
                .segment_started_at_ms
                .or(self.runtime.started_at_ms)
                .unwrap_or(now_ms - (seg_elapsed.round() as i64) * 1000);
            repo::insert_session(
                conn,
                &NewSessionInput {
                    task_id: self.runtime.current_task_id,
                    task_title_snapshot: &title,
                    kind: "focus",
                    status: "aborted",
                    source: "timer",
                    started_at: start_ms,
                    ended_at: now_ms,
                    target_sec: self.runtime.target_sec,
                    actual_sec: seg_elapsed.floor() as i64,
                    paused_sec: self.runtime.paused_sec.round() as i64,
                    pause_count: self.runtime.pause_count,
                    pomo_credit: 0,
                    note: "",
                },
                now_ms,
            )?;
            self.rotate_current_task_after_done(conn)?;
            self.reset_to_idle(conn, now_ms)?;
            return Ok(FinishRequestOutcome::AbortedUnder5m);
        }

        let seg_elapsed = (elapsed - self.runtime.segment_confirmed_sec).max(0.0);
        let has_prior_segment = self.runtime.segment_confirmed_sec >= MIN_SEGMENT_RECORD_SEC;
        let elapsed_min = (elapsed / 60.0).round().max(1.0) as i64;
        let segment_elapsed_min = if seg_elapsed < MIN_SEGMENT_RECORD_SEC {
            0
        } else {
            (seg_elapsed / 60.0).round().max(1.0) as i64
        };
        let rem_min = (((self.runtime.target_sec as f64) - elapsed) / 60.0)
            .ceil()
            .max(1.0) as i64;
        Ok(FinishRequestOutcome::ConfirmRequired {
            elapsed_min,
            segment_elapsed_min,
            remaining_min: rem_min,
            has_prior_segment,
        })
    }

    pub fn confirm_finish_focus(
        &mut self,
        conn: &Connection,
        choice: FinishChoice,
    ) -> Result<(), AppError> {
        self.transaction(conn, |engine, conn| engine.confirm_finish_focus_inner(conn, choice))
    }

    fn confirm_finish_focus_inner(
        &mut self,
        conn: &Connection,
        choice: FinishChoice,
    ) -> Result<(), AppError> {
        if !self.runtime.state.is_active_focus() {
            return Err(AppError::InvalidState("当前无进行中的专注".into()));
        }
        self.sync_monotonic();
        self.clear_undo();
        let now_ms = self.clock.wall_ms();
        self.persist_current_task_pause(conn)?;
        let elapsed = self.runtime.confirmed_sec;
        let seg_elapsed = (elapsed - self.runtime.segment_confirmed_sec).max(0.0);
        let has_prior_segment = self.runtime.segment_confirmed_sec >= MIN_SEGMENT_RECORD_SEC;
        let should_record_segment = !has_prior_segment || seg_elapsed >= MIN_SEGMENT_RECORD_SEC;
        let title = self.resolve_current_task_title(conn)?;

        if let Some(tid) = self.runtime.current_task_id {
            repo::set_task_done(conn, tid, true, now_ms)?;
        }

        match choice {
            FinishChoice::Overlearn => {
                self.runtime.state = PomodoroPhase::Overlearning;
                self.runtime.last_checkpoint_ms = now_ms;
                self.reset_mono_anchor();
                repo::save_runtime_state(conn, &self.runtime)?;
            }
            FinishChoice::EarlyBreak => {
                if should_record_segment {
                    let start_ms = self
                        .runtime
                        .segment_started_at_ms
                        .or(self.runtime.started_at_ms)
                        .unwrap_or(now_ms - (seg_elapsed.round() as i64) * 1000);
                    repo::insert_session(
                        conn,
                        &NewSessionInput {
                            task_id: self.runtime.current_task_id,
                            task_title_snapshot: &title,
                            kind: "focus",
                            status: "early_done",
                            source: "timer",
                            started_at: start_ms,
                            ended_at: now_ms,
                            target_sec: self.runtime.target_sec,
                            actual_sec: seg_elapsed.floor() as i64,
                            paused_sec: self.runtime.paused_sec.round() as i64,
                            pause_count: self.runtime.pause_count,
                            pomo_credit: 0,
                            note: "",
                        },
                        now_ms,
                    )?;
                }
                self.rotate_current_task_after_done(conn)?;
                self.capture_pre_break_surface();
                self.enter_break(conn, BreakKind::Short, now_ms)?;
            }
            FinishChoice::EarlyIdle => {
                if should_record_segment {
                    let start_ms = self
                        .runtime
                        .segment_started_at_ms
                        .or(self.runtime.started_at_ms)
                        .unwrap_or(now_ms - (seg_elapsed.round() as i64) * 1000);
                    repo::insert_session(
                        conn,
                        &NewSessionInput {
                            task_id: self.runtime.current_task_id,
                            task_title_snapshot: &title,
                            kind: "focus",
                            status: "early_done",
                            source: "timer",
                            started_at: start_ms,
                            ended_at: now_ms,
                            target_sec: self.runtime.target_sec,
                            actual_sec: seg_elapsed.floor() as i64,
                            paused_sec: self.runtime.paused_sec.round() as i64,
                            pause_count: self.runtime.pause_count,
                            pomo_credit: 0,
                            note: "",
                        },
                        now_ms,
                    )?;
                }
                self.rotate_current_task_after_done(conn)?;
                self.reset_to_idle(conn, now_ms)?;
            }
        }
        Ok(())
    }

    /// Ending OVERLEARNING early preserves valid focus duration (`early_done`, not `aborted`).
    pub fn finish_overlearning(&mut self, conn: &Connection) -> Result<(), AppError> {
        self.transaction(conn, Self::finish_overlearning_inner)
    }

    fn finish_overlearning_inner(&mut self, conn: &Connection) -> Result<(), AppError> {
        if self.runtime.state != PomodoroPhase::Overlearning {
            return Err(AppError::InvalidState("当前不在复盘状态".into()));
        }
        self.sync_monotonic();
        self.clear_undo();
        let now_ms = self.clock.wall_ms();
        self.persist_current_task_pause(conn)?;
        let seg_elapsed = (self.runtime.confirmed_sec - self.runtime.segment_confirmed_sec).max(0.0);
        let has_prior_segment = self.runtime.segment_confirmed_sec >= MIN_SEGMENT_RECORD_SEC;
        if !has_prior_segment || seg_elapsed >= MIN_SEGMENT_RECORD_SEC {
            let title = self.resolve_current_task_title(conn)?;
            let start_ms = self
                .runtime
                .segment_started_at_ms
                .or(self.runtime.started_at_ms)
                .unwrap_or(now_ms - (seg_elapsed.round() as i64) * 1000);
            repo::insert_session(
                conn,
                &NewSessionInput {
                    task_id: self.runtime.current_task_id,
                    task_title_snapshot: &title,
                    kind: "focus",
                    status: "early_done",
                    source: "timer",
                    started_at: start_ms,
                    ended_at: now_ms,
                    target_sec: self.runtime.target_sec,
                    actual_sec: seg_elapsed.floor() as i64,
                    paused_sec: self.runtime.paused_sec.round() as i64,
                    pause_count: self.runtime.pause_count,
                    pomo_credit: 0,
                    note: "",
                },
                now_ms,
            )?;
        }
        self.rotate_current_task_after_done(conn)?;
        self.reset_to_idle(conn, now_ms)?;
        Ok(())
    }

    pub fn abort_focus(&mut self, conn: &Connection) -> Result<(), AppError> {
        self.transaction(conn, Self::abort_focus_inner)
    }

    fn abort_focus_inner(&mut self, conn: &Connection) -> Result<(), AppError> {
        if !matches!(self.runtime.state, PomodoroPhase::Focusing | PomodoroPhase::Paused) {
            return Err(AppError::InvalidState("当前不在可放弃的专注状态".into()));
        }
        self.sync_monotonic();
        self.clear_undo();
        let now_ms = self.clock.wall_ms();
        self.persist_current_task_pause(conn)?;
        let seg_elapsed = (self.runtime.confirmed_sec - self.runtime.segment_confirmed_sec).max(0.0);
        let title = self.resolve_current_task_title(conn)?;
        let start_ms = self
            .runtime
            .segment_started_at_ms
            .or(self.runtime.started_at_ms)
            .unwrap_or(now_ms - (seg_elapsed.round() as i64) * 1000);
        repo::insert_session(
            conn,
            &NewSessionInput {
                task_id: self.runtime.current_task_id,
                task_title_snapshot: &title,
                kind: "focus",
                status: "aborted",
                source: "timer",
                started_at: start_ms,
                ended_at: now_ms,
                target_sec: self.runtime.target_sec,
                actual_sec: seg_elapsed.floor() as i64,
                paused_sec: self.runtime.paused_sec.round() as i64,
                pause_count: self.runtime.pause_count,
                pomo_credit: 0,
                note: "",
            },
            now_ms,
        )?;
        self.reset_to_idle(conn, now_ms)?;
        Ok(())
    }

    pub fn extend_break(&mut self, conn: &Connection, delta_min: i32) -> Result<i64, AppError> {
        self.transaction(conn, |engine, conn| engine.extend_break_inner(conn, delta_min))
    }

    fn extend_break_inner(&mut self, conn: &Connection, delta_min: i32) -> Result<i64, AppError> {
        if !matches!(
            self.runtime.state,
            PomodoroPhase::ShortBreak | PomodoroPhase::LongBreak
        ) {
            return Err(AppError::InvalidState("当前不在休息中".into()));
        }
        self.sync_monotonic();
        let max_sec = (MAX_BREAK_MINUTES as i64) * 60;
        let next = (self.runtime.target_sec + (delta_min as i64) * 60).min(max_sec);
        if next <= self.runtime.target_sec {
            return Err(AppError::Validation(format!(
                "单次休息已达上限 {MAX_BREAK_MINUTES} 分钟"
            )));
        }
        self.runtime.target_sec = next;
        self.runtime.last_checkpoint_ms = self.clock.wall_ms();
        self.reset_mono_anchor();
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(next)
    }

    pub fn exit_break(&mut self, conn: &Connection, start_next_focus: bool) -> Result<(), AppError> {
        self.transaction(conn, |engine, conn| engine.exit_break_inner(conn, start_next_focus))
    }

    fn exit_break_inner(&mut self, conn: &Connection, start_next_focus: bool) -> Result<(), AppError> {
        let now_ms = self.clock.wall_ms();
        if !matches!(self.runtime.state, PomodoroPhase::ShortBreak | PomodoroPhase::LongBreak | PomodoroPhase::BreakDone) {
            return Err(AppError::InvalidState("当前不在休息中".into()));
        }
        let is_long = self.runtime.state == PomodoroPhase::LongBreak
            || (self.runtime.state == PomodoroPhase::BreakDone
                && self.runtime.last_break_kind == BreakKind::Long);

        if matches!(
            self.runtime.state,
            PomodoroPhase::ShortBreak | PomodoroPhase::LongBreak
        ) {
            self.sync_monotonic();
            let title = self.resolve_current_task_title(conn)?;
            let start_ms = self
                .runtime
                .started_at_ms
                .unwrap_or(now_ms - (self.runtime.confirmed_sec.round() as i64) * 1000);
            repo::insert_session(
                conn,
                &NewSessionInput {
                    task_id: self.runtime.current_task_id,
                    task_title_snapshot: &title,
                    kind: if is_long { "long_break" } else { "short_break" },
                    status: "skipped",
                    source: "timer",
                    started_at: start_ms,
                    ended_at: now_ms,
                    target_sec: self.runtime.target_sec,
                    actual_sec: self.runtime.confirmed_sec.round() as i64,
                    paused_sec: 0,
                    pause_count: 0,
                    pomo_credit: 0,
                    note: "",
                },
                now_ms,
            )?;
        }

        // CRITICAL RULE: Only reset cycle_index after a LONG break, NEVER after a short break!
        if is_long {
            self.runtime.cycle_index = 0;
        }

        if start_next_focus {
            self.start_focus_inner(conn, None)?;
        } else {
            self.reset_to_idle(conn, now_ms)?;
        }
        Ok(())
    }

    fn complete_focus_naturally(&mut self, conn: &Connection) -> Result<TickEffect, AppError> {
        if self.runtime.completed_token == self.runtime.phase_token {
            return Ok(TickEffect::None);
        }
        self.runtime.completed_token = self.runtime.phase_token;
        self.clear_undo();

        let now_ms = self.clock.wall_ms();
        self.persist_current_task_pause(conn)?;
        let title = self.resolve_current_task_title(conn)?;
        let seg_actual = (self.runtime.target_sec as f64 - self.runtime.segment_confirmed_sec)
            .max(0.0)
            .round() as i64;
        let start_ms = self
            .runtime
            .segment_started_at_ms
            .or(self.runtime.started_at_ms)
            .unwrap_or(now_ms - seg_actual * 1000);
        repo::insert_session(
            conn,
            &NewSessionInput {
                task_id: self.runtime.current_task_id,
                task_title_snapshot: &title,
                kind: "focus",
                status: "completed",
                source: "timer",
                started_at: start_ms,
                ended_at: now_ms,
                target_sec: self.runtime.target_sec,
                actual_sec: seg_actual,
                paused_sec: self.runtime.paused_sec.round() as i64,
                pause_count: self.runtime.pause_count,
                pomo_credit: 1,
                note: "",
            },
            now_ms,
        )?;

        self.rotate_current_task_after_done(conn)?;

        self.runtime.cycle_index = (self.runtime.cycle_index + 1).min(self.settings.cycles_per_long);
        let break_kind = if self.runtime.cycle_index >= self.settings.cycles_per_long {
            BreakKind::Long
        } else {
            BreakKind::Short
        };
        self.capture_pre_break_surface();
        let pre = self.runtime.pre_break_surface;
        self.runtime.last_break_kind = break_kind;

        if self.settings.auto_enter_break {
            self.enter_break(conn, break_kind, now_ms)?;
        } else {
            self.reset_to_idle(conn, now_ms)?;
        }

        Ok(TickEffect::FocusCompleted {
            break_kind,
            pre_break_surface: pre,
            auto_enter_break: self.settings.auto_enter_break,
        })
    }

    fn complete_break_naturally(&mut self, conn: &Connection) -> Result<TickEffect, AppError> {
        let now_ms = self.clock.wall_ms();
        let was_long = self.runtime.state == PomodoroPhase::LongBreak;
        let title = self.resolve_current_task_title(conn)?;
        let start_ms = self
            .runtime
            .started_at_ms
            .unwrap_or(now_ms - self.runtime.target_sec * 1000);

        repo::insert_session(
            conn,
            &NewSessionInput {
                task_id: self.runtime.current_task_id,
                task_title_snapshot: &title,
                kind: if was_long { "long_break" } else { "short_break" },
                status: "completed",
                source: "timer",
                started_at: start_ms,
                ended_at: now_ms,
                target_sec: self.runtime.target_sec,
                actual_sec: self.runtime.target_sec,
                paused_sec: 0,
                pause_count: 0,
                pomo_credit: 0,
                note: "",
            },
            now_ms,
        )?;

        if was_long {
            self.runtime.cycle_index = 0;
        }
        self.runtime.last_break_kind = if was_long {
            BreakKind::Long
        } else {
            BreakKind::Short
        };
        let pre = self.runtime.pre_break_surface;

        if self.settings.auto_start_focus {
            self.start_focus_inner(conn, None)?;
        } else if pre == PreBreakSurface::Hidden {
            self.reset_to_idle(conn, now_ms)?;
            self.runtime.surface = WindowSurface::Capsule;
            self.runtime.capsule_visible = false;
            repo::save_runtime_state(conn, &self.runtime)?;
        } else if pre == PreBreakSurface::Standard {
            self.reset_to_idle(conn, now_ms)?;
        } else {
            self.runtime.state = PomodoroPhase::BreakDone;
            self.runtime.surface = WindowSurface::Rest;
            self.runtime.confirmed_sec = 0.0;
            self.runtime.started_at_ms = None;
            self.runtime.last_checkpoint_ms = now_ms;
            self.reset_mono_anchor();
            repo::save_runtime_state(conn, &self.runtime)?;
        }

        Ok(TickEffect::BreakEnded {
            was_long,
            auto_start_focus: self.settings.auto_start_focus,
            pre_break_surface: pre,
        })
    }

    fn capture_pre_break_surface(&mut self) {
        self.runtime.pre_break_surface = if !self.runtime.capsule_visible {
            PreBreakSurface::Hidden
        } else if self.runtime.surface == WindowSurface::Standard {
            PreBreakSurface::Standard
        } else if self.runtime.capsule_visible {
            PreBreakSurface::Capsule
        } else {
            PreBreakSurface::Hidden
        };
    }

    fn enter_break(
        &mut self,
        conn: &Connection,
        kind: BreakKind,
        now_ms: i64,
    ) -> Result<(), AppError> {
        self.runtime.state = if kind == BreakKind::Long {
            PomodoroPhase::LongBreak
        } else {
            PomodoroPhase::ShortBreak
        };
        self.runtime.surface = WindowSurface::Rest;
        self.runtime.capsule_visible = true;
        self.runtime.last_break_kind = kind;
        self.runtime.target_sec = (if kind == BreakKind::Long {
            self.settings.long_break_min
        } else {
            self.settings.short_break_min
        } as i64)
            * 60;
        self.runtime.confirmed_sec = 0.0;
        self.runtime.segment_confirmed_sec = 0.0;
        self.runtime.paused_sec = 0.0;
        self.runtime.pause_count = 0;
        self.runtime.started_at_ms = Some(now_ms);
        self.runtime.segment_started_at_ms = None;
        self.runtime.last_checkpoint_ms = now_ms;
        self.sync_current_task_pause(conn)?;
        self.reset_mono_anchor();
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(())
    }

    fn reset_to_idle(&mut self, conn: &Connection, now_ms: i64) -> Result<(), AppError> {
        self.runtime.state = PomodoroPhase::Idle;
        self.runtime.surface = WindowSurface::Standard;
        self.runtime.capsule_visible = true;
        self.runtime.target_sec = (self.settings.focus_min as i64) * 60;
        self.runtime.confirmed_sec = 0.0;
        self.runtime.segment_confirmed_sec = 0.0;
        self.runtime.paused_sec = 0.0;
        self.runtime.pause_count = 0;
        self.runtime.started_at_ms = None;
        self.runtime.segment_started_at_ms = None;
        self.runtime.last_checkpoint_ms = now_ms;
        self.sync_current_task_pause(conn)?;
        self.reset_mono_anchor();
        repo::save_runtime_state(conn, &self.runtime)?;
        Ok(())
    }

    fn resolve_current_task_title(&self, conn: &Connection) -> Result<String, AppError> {
        if let Some(tid) = self.runtime.current_task_id {
            if let Some(t) = repo::get_task_by_id(conn, tid)? {
                return Ok(t.name);
            }
        }
        Ok("自由专注".to_string())
    }

    fn rotate_current_task_after_done(&mut self, conn: &Connection) -> Result<(), AppError> {
        if let Some(tid) = self.runtime.current_task_id {
            if let Some(t) = repo::get_task_by_id(conn, tid)? {
                if !t.done {
                    return Ok(());
                }
            }
        }
        self.runtime.current_task_id = repo::first_open_task_id(conn)?;
        Ok(())
    }
}
