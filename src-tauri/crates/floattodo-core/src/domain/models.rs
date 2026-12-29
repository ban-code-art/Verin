use std::collections::HashMap;

use serde::{Deserialize, Serialize};

pub const FOCUS_MIN_LIMIT: i32 = 25;
pub const FOCUS_MAX_LIMIT: i32 = 90;
pub const MAX_BREAK_MINUTES: i32 = 60;
pub const EARLY_FINISH_THRESHOLD_SEC: f64 = 300.0;

pub const CAPSULE_MIN_WIDTH: i32 = 220;
pub const CAPSULE_DEFAULT_WIDTH: i32 = 320;
pub const CAPSULE_DEFAULT_WIDTH_NO_TIME: i32 = 294;
pub const CAPSULE_MAX_WIDTH: i32 = 640;

pub const CAPSULE_MIN_HEIGHT: i32 = 40;
pub const CAPSULE_DEFAULT_HEIGHT: i32 = 52;
pub const CAPSULE_MAX_HEIGHT: i32 = 120;

pub fn capsule_border_radius_logical(height: f64) -> f64 {
    if height >= 72.0 {
        (height * 0.2).clamp(15.0, 20.0)
    } else {
        (height * 0.327).clamp(13.0, 20.0)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PomodoroPhase {
    Idle,
    Focusing,
    Paused,
    Overlearning,
    ShortBreak,
    LongBreak,
    BreakDone,
}

impl PomodoroPhase {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Idle => "IDLE",
            Self::Focusing => "FOCUSING",
            Self::Paused => "PAUSED",
            Self::Overlearning => "OVERLEARNING",
            Self::ShortBreak => "SHORT_BREAK",
            Self::LongBreak => "LONG_BREAK",
            Self::BreakDone => "BREAK_DONE",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "FOCUSING" => Self::Focusing,
            "PAUSED" => Self::Paused,
            "OVERLEARNING" => Self::Overlearning,
            "SHORT_BREAK" => Self::ShortBreak,
            "LONG_BREAK" => Self::LongBreak,
            "BREAK_DONE" => Self::BreakDone,
            _ => Self::Idle,
        }
    }

    pub fn is_ticking(&self) -> bool {
        matches!(
            self,
            Self::Focusing | Self::Overlearning | Self::ShortBreak | Self::LongBreak
        )
    }

    pub fn is_active_focus(&self) -> bool {
        matches!(self, Self::Focusing | Self::Paused | Self::Overlearning)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowSurface {
    Capsule,
    Standard,
    Rest,
}

impl WindowSurface {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Capsule => "capsule",
            Self::Standard => "standard",
            Self::Rest => "rest",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "capsule" => Self::Capsule,
            "rest" => Self::Rest,
            _ => Self::Standard,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreBreakSurface {
    Capsule,
    Standard,
    Hidden,
}

impl PreBreakSurface {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Capsule => "capsule",
            Self::Standard => "standard",
            Self::Hidden => "hidden",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "standard" => Self::Standard,
            "hidden" => Self::Hidden,
            _ => Self::Capsule,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BreakKind {
    Short,
    Long,
}

impl BreakKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Short => "short",
            Self::Long => "long",
        }
    }

    pub fn from_db(s: &str) -> Self {
        if s == "long" {
            Self::Long
        } else {
            Self::Short
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub focus_min: i32,
    pub short_break_min: i32,
    pub long_break_min: i32,
    pub cycles_per_long: i32,
    pub strict_mode: bool,
    pub auto_enter_break: bool,
    pub auto_start_focus: bool,
    pub auto_capsule: bool,
    pub capsule_show_time: bool,
    pub capsule_show_progress: bool,
    pub capsule_width: i32,
    pub capsule_height: i32,
    pub capsule_custom_size: bool,
    pub pause_warning_card_enabled: bool,
    pub sound_enabled: bool,
    pub sound_volume: i32,
    pub sound_profile: String,
    pub theme: String,
    pub pinned: bool,
    pub hover_scheme: String,
    pub morph_scheme: String,
    pub auto_start_os: bool,
    pub global_hotkey: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            focus_min: 25,
            short_break_min: 5,
            long_break_min: 20,
            cycles_per_long: 4,
            strict_mode: false,
            auto_enter_break: true,
            auto_start_focus: false,
            auto_capsule: true,
            capsule_show_time: true,
            capsule_show_progress: true,
            capsule_width: CAPSULE_DEFAULT_WIDTH,
            capsule_height: CAPSULE_DEFAULT_HEIGHT,
            capsule_custom_size: false,
            pause_warning_card_enabled: true,
            sound_enabled: true,
            sound_volume: 72,
            sound_profile: "bell".to_string(),
            theme: "day".to_string(),
            pinned: true,
            hover_scheme: "dock".to_string(),
            morph_scheme: "unfurl".to_string(),
            auto_start_os: false,
            global_hotkey: "Alt+H".to_string(),
        }
    }
}

impl AppSettings {
    pub fn clamp_in_place(&mut self) {
        self.focus_min = self.focus_min.clamp(FOCUS_MIN_LIMIT, FOCUS_MAX_LIMIT);
        self.short_break_min = self.short_break_min.clamp(1, 15);
        self.long_break_min = self.long_break_min.clamp(10, 45);
        self.cycles_per_long = self.cycles_per_long.clamp(2, 8);
        self.capsule_width = self.capsule_width.clamp(CAPSULE_MIN_WIDTH, CAPSULE_MAX_WIDTH);
        self.capsule_height = self
            .capsule_height
            .clamp(CAPSULE_MIN_HEIGHT, CAPSULE_MAX_HEIGHT);
        self.sound_volume = self.sound_volume.clamp(0, 100);
        if !matches!(self.sound_profile.as_str(), "bell" | "bamboo" | "chord") {
            self.sound_profile = "bell".to_string();
        }
        if !matches!(self.theme.as_str(), "day" | "night") {
            self.theme = "day".to_string();
        }
        if !matches!(self.hover_scheme.as_str(), "dock" | "veil" | "wing") {
            self.hover_scheme = "dock".to_string();
        }
        if !matches!(self.morph_scheme.as_str(), "unfurl" | "iris" | "mist") {
            self.morph_scheme = "unfurl".to_string();
        }
        if self.global_hotkey.trim().is_empty() {
            self.global_hotkey = "Alt+H".to_string();
        }
    }

    pub fn effective_capsule_logical_size(&self) -> (f64, f64) {
        if self.capsule_custom_size {
            (
                self.capsule_width
                    .clamp(CAPSULE_MIN_WIDTH, CAPSULE_MAX_WIDTH) as f64,
                self.capsule_height
                    .clamp(CAPSULE_MIN_HEIGHT, CAPSULE_MAX_HEIGHT) as f64,
            )
        } else {
            let w = if self.capsule_show_time {
                CAPSULE_DEFAULT_WIDTH
            } else {
                CAPSULE_DEFAULT_WIDTH_NO_TIME
            };
            (w as f64, CAPSULE_DEFAULT_HEIGHT as f64)
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSubstep {
    pub id: i64,
    pub task_id: i64,
    pub text: String,
    pub done: bool,
    pub sort_order: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: i64,
    pub name: String,
    pub note: String,
    pub sort_order: i32,
    pub done: bool,
    pub done_pomo: i32,
    pub actual_sec: i64,
    pub paused_sec: f64,
    pub created_at: i64,
    pub updated_at: i64,
    pub completed_at: Option<i64>,
    pub subs: Vec<TaskSubstep>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaterItem {
    pub id: i64,
    pub text: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusSession {
    pub id: i64,
    pub task_id: Option<i64>,
    pub task_title_snapshot: String,
    pub kind: String,
    pub status: String,
    pub source: String,
    pub stat_day: i32,
    pub started_at: i64,
    pub ended_at: i64,
    pub target_sec: i64,
    pub actual_sec: i64,
    pub paused_sec: i64,
    pub pause_count: i32,
    pub pomo_credit: i32,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSnapshot {
    pub state: PomodoroPhase,
    pub surface: WindowSurface,
    pub capsule_visible: bool,
    pub pre_break_surface: PreBreakSurface,
    pub current_task_id: Option<i64>,
    pub cycle_index: i32,
    pub phase_token: i64,
    pub completed_token: i64,
    pub target_sec: i64,
    pub confirmed_sec: f64,
    pub segment_confirmed_sec: f64,
    pub paused_sec: f64,
    pub task_paused_sec: f64,
    pub pause_count: i32,
    pub started_at_ms: Option<i64>,
    pub segment_started_at_ms: Option<i64>,
    pub last_checkpoint_ms: i64,
    pub last_break_kind: BreakKind,
}

impl RuntimeSnapshot {
    pub fn idle(now_ms: i64, focus_min: i32) -> Self {
        Self {
            state: PomodoroPhase::Idle,
            surface: WindowSurface::Standard,
            capsule_visible: true,
            pre_break_surface: PreBreakSurface::Capsule,
            current_task_id: None,
            cycle_index: 0,
            phase_token: 1,
            completed_token: 0,
            target_sec: (focus_min.clamp(FOCUS_MIN_LIMIT, FOCUS_MAX_LIMIT) as i64) * 60,
            confirmed_sec: 0.0,
            segment_confirmed_sec: 0.0,
            paused_sec: 0.0,
            task_paused_sec: 0.0,
            pause_count: 0,
            started_at_ms: None,
            segment_started_at_ms: None,
            last_checkpoint_ms: now_ms,
            last_break_kind: BreakKind::Short,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayTrendBar {
    pub stat_day: i32,
    pub label: String,
    pub pomos: i32,
    pub focus_sec: i64,
    pub valid_count: i32,
    pub is_today: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsSummary {
    pub today_sec: i64,
    pub today_pomos: i32,
    pub week_sec: i64,
    pub bars: Vec<DayTrendBar>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPageDto {
    pub items: Vec<FocusSession>,
    pub total: i64,
    pub has_more: bool,
    pub day_totals: HashMap<i32, i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum FinishRequestOutcome {
    AbortedUnder5m,
    #[serde(rename_all = "camelCase")]
    ConfirmRequired {
        elapsed_min: i64,
        segment_elapsed_min: i64,
        remaining_min: i64,
        has_prior_segment: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickCompleteOutcome {
    pub completed_task_id: i64,
    pub completed_task_name: String,
    pub next_task_id: Option<i64>,
    pub exited_pause: bool,
    pub low_remaining: bool,
    pub can_undo: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetRoundOutcome {
    pub preserved_min: i32,
}
