export type PomodoroPhase =
  | 'IDLE'
  | 'FOCUSING'
  | 'PAUSED'
  | 'OVERLEARNING'
  | 'SHORT_BREAK'
  | 'LONG_BREAK'
  | 'BREAK_DONE';

export type WindowSurface = 'capsule' | 'standard' | 'rest';
export type CapsuleArchetype = 'compact' | 'wide' | 'mini-card' | 'note-card' | 'studio-card';
export type PreBreakSurface = 'capsule' | 'standard' | 'hidden';
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export type BreakKind = 'short' | 'long';
export type SessionKind = 'focus' | 'short_break' | 'long_break';
export type SessionStatus = 'completed' | 'early_done' | 'aborted' | 'skipped';
export type SessionSource = 'timer' | 'manual';
export type SessionFilter = 'all' | 'valid';
export type SoundProfile = 'bell' | 'bamboo' | 'chord';
export type ThemeMode = 'day' | 'night';

export interface AppSettings {
  focusMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  cyclesPerLong: number;
  strictMode: boolean;
  autoEnterBreak: boolean;
  autoStartFocus: boolean;
  autoCapsule: boolean;
  capsuleShowTime: boolean;
  capsuleShowProgress: boolean;
  capsuleWidth: number;
  capsuleHeight: number;
  capsuleCustomSize: boolean;
  pauseWarningCardEnabled: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  soundProfile: SoundProfile;
  theme: ThemeMode;
  pinned: boolean;
  hoverScheme: 'dock' | 'veil' | 'wing';
  morphScheme: 'unfurl' | 'iris' | 'mist';
  autoStartOs: boolean;
  globalHotkey: string;
}

export interface TaskSubstep {
  id: number;
  taskId: number;
  text: string;
  done: boolean;
  sortOrder: number;
}

export interface TaskItem {
  id: number;
  name: string;
  note: string;
  sortOrder: number;
  done: boolean;
  donePomo: number;
  actualSec: number;
  pausedSec: number;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  subs: TaskSubstep[];
}

export interface LaterItem {
  id: number;
  text: string;
  createdAt: number;
}

export interface FocusSession {
  id: number;
  taskId: number | null;
  taskTitleSnapshot: string;
  kind: SessionKind;
  status: SessionStatus;
  source: SessionSource;
  statDay: number;
  startedAt: number;
  endedAt: number;
  targetSec: number;
  actualSec: number;
  pausedSec: number;
  pauseCount: number;
  pomoCredit: number;
  note: string;
}

export interface RuntimeSnapshot {
  state: PomodoroPhase;
  surface: WindowSurface;
  capsuleVisible: boolean;
  preBreakSurface: PreBreakSurface;
  currentTaskId: number | null;
  cycleIndex: number;
  phaseToken: number;
  completedToken: number;
  targetSec: number;
  confirmedSec: number;
  segmentConfirmedSec: number;
  pausedSec: number;
  taskPausedSec: number;
  pauseCount: number;
  startedAtMs: number | null;
  segmentStartedAtMs: number | null;
  lastBreakKind: BreakKind;
}

export interface DayTrendBar {
  statDay: number;
  label: string;
  pomos: number;
  focusSec: number;
  validCount: number;
  isToday: boolean;
}

export interface StatsSummary {
  todaySec: number;
  todayPomos: number;
  weekSec: number;
  bars: DayTrendBar[];
}

export interface SessionPageDto {
  items: FocusSession[];
  total: number;
  hasMore: boolean;
  dayTotals: Record<string, number>;
}

export interface BootstrapState {
  version: string;
  settings: AppSettings;
  tasks: TaskItem[];
  laterItems: LaterItem[];
  sessions: FocusSession[];
  runtime: RuntimeSnapshot;
  stats: StatsSummary;
  effectiveHotkey: string;
  recoveryNotice: string | null;
}

export interface TimerTickPayload {
  phaseToken: number;
  confirmedSec: number;
  pausedSec: number;
  taskPausedSec: number;
  targetSec: number;
}

export interface VisualRect { x: number; y: number; w: number; h: number }

export interface ResizeStep { width: number; height: number }

export interface ResizeCanvas {
  frameId: number;
  canvas: VisualRect;
  origin: VisualRect;
  dpiScale: number;
  minW: number;
  maxW: number;
  minH: number;
  maxH: number;
}

export interface MorphCanvas {
  id: number;
  canvas: VisualRect;
  from: VisualRect;
  to: VisualRect;
  work: VisualRect;
  dpiScale: number;
  surface: WindowSurface;
}

export type FinishRequestOutcome =
  | { outcome: 'aborted_under_5m' }
  | {
      outcome: 'confirm_required';
      elapsedMin: number;
      segmentElapsedMin: number;
      remainingMin: number;
      hasPriorSegment: boolean;
    };

export interface QuickCompleteOutcome {
  completedTaskId: number;
  completedTaskName: string;
  nextTaskId: number | null;
  exitedPause: boolean;
  lowRemaining: boolean;
  canUndo: boolean;
}

export interface ResetRoundOutcome {
  preservedMin: number;
}

export interface SettingsUpdateResult {
  settings: AppSettings;
  effectiveHotkey: string;
  hotkeyFallbackUsed: boolean;
}

export interface TourStageBounds {
  frameId?: number;
  appX: number;
  appY: number;
  stageW: number;
  stageH: number;
}
