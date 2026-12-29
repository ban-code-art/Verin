-- Verin Schema v2: Task-level cumulative pause & mid-round focus segment tracking

ALTER TABLE tasks ADD COLUMN paused_sec REAL NOT NULL DEFAULT 0 CHECK (paused_sec >= 0);
ALTER TABLE runtime_state ADD COLUMN segment_confirmed_sec REAL NOT NULL DEFAULT 0 CHECK (segment_confirmed_sec >= 0);
ALTER TABLE runtime_state ADD COLUMN segment_started_at_ms INTEGER;
