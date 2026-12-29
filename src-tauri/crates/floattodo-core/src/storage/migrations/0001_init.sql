-- FloatTodo Schema v1 (Matches docs/DATABASE.md 1:1)

CREATE TABLE IF NOT EXISTS tasks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0 AND length(name) <= 100),
  note         TEXT    NOT NULL DEFAULT '',
  sort_order   INTEGER NOT NULL DEFAULT 0,
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  done_pomo    INTEGER NOT NULL DEFAULT 0 CHECK (done_pomo >= 0),
  actual_sec   INTEGER NOT NULL DEFAULT 0 CHECK (actual_sec >= 0),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_tasks_done_order ON tasks (done, sort_order ASC, id DESC);

CREATE TABLE IF NOT EXISTS task_substeps (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  text       TEXT    NOT NULL CHECK (length(trim(text)) > 0 AND length(text) <= 200),
  done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_substeps_task ON task_substeps (task_id, sort_order ASC, id ASC);

CREATE TABLE IF NOT EXISTS later_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  text       TEXT    NOT NULL CHECK (length(trim(text)) > 0 AND length(text) <= 100),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_later_created ON later_items (created_at DESC);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id             INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  task_title_snapshot TEXT    NOT NULL DEFAULT '自由专注',
  kind                TEXT    NOT NULL CHECK (kind IN ('focus', 'short_break', 'long_break')),
  status              TEXT    NOT NULL CHECK (status IN ('completed', 'early_done', 'aborted', 'skipped')),
  source              TEXT    NOT NULL DEFAULT 'timer' CHECK (source IN ('timer', 'manual')),
  stat_day            INTEGER NOT NULL,
  started_at          INTEGER NOT NULL,
  ended_at            INTEGER NOT NULL,
  target_sec          INTEGER NOT NULL CHECK (target_sec >= 0),
  actual_sec          INTEGER NOT NULL CHECK (actual_sec >= 0),
  paused_sec          INTEGER NOT NULL DEFAULT 0 CHECK (paused_sec >= 0),
  pause_count         INTEGER NOT NULL DEFAULT 0 CHECK (pause_count >= 0),
  pomo_credit         INTEGER NOT NULL DEFAULT 0 CHECK (pomo_credit >= 0),
  note                TEXT    NOT NULL DEFAULT '',
  created_at          INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_day_kind ON focus_sessions (stat_day DESC, kind, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_task     ON focus_sessions (task_id);

CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT    NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS window_positions (
  surface_key  TEXT PRIMARY KEY CHECK (surface_key IN ('capsule', 'standard')),
  x            INTEGER NOT NULL,
  y            INTEGER NOT NULL,
  monitor_id   TEXT    NOT NULL,
  work_sig     TEXT    NOT NULL DEFAULT '',
  dpi_scale    REAL    NOT NULL DEFAULT 1.0,
  is_custom    INTEGER NOT NULL DEFAULT 0 CHECK (is_custom IN (0, 1)),
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS runtime_state (
  id                 INTEGER PRIMARY KEY CHECK (id = 1),
  state              TEXT    NOT NULL DEFAULT 'IDLE'
                     CHECK (state IN ('IDLE','FOCUSING','PAUSED','OVERLEARNING','SHORT_BREAK','LONG_BREAK','BREAK_DONE')),
  surface            TEXT    NOT NULL DEFAULT 'standard'
                     CHECK (surface IN ('capsule','standard','rest')),
  capsule_visible    INTEGER NOT NULL DEFAULT 1 CHECK (capsule_visible IN (0, 1)),
  pre_break_surface  TEXT    NOT NULL DEFAULT 'capsule'
                     CHECK (pre_break_surface IN ('capsule','standard','hidden')),
  current_task_id    INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  cycle_index        INTEGER NOT NULL DEFAULT 0 CHECK (cycle_index >= 0),
  phase_token        INTEGER NOT NULL DEFAULT 1,
  completed_token    INTEGER NOT NULL DEFAULT 0,
  target_sec         INTEGER NOT NULL DEFAULT 1500,
  confirmed_sec      REAL    NOT NULL DEFAULT 0,
  paused_sec         REAL    NOT NULL DEFAULT 0,
  pause_count        INTEGER NOT NULL DEFAULT 0,
  started_at_ms      INTEGER,
  last_checkpoint_ms INTEGER NOT NULL,
  last_break_kind    TEXT    NOT NULL DEFAULT 'short' CHECK (last_break_kind IN ('short','long'))
);
