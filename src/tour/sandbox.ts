import type { AppIpcClient } from '../ipc/client';
import type {
  AppSettings,
  BootstrapState,
  FinishRequestOutcome,
  FocusSession,
  LaterItem,
  MorphCanvas,
  ResizeCanvas,
  ResizeEdge,
  ResizeStep,
  RuntimeSnapshot,
  SessionFilter,
  SessionPageDto,
  SettingsUpdateResult,
  StatsSummary,
  TaskItem,
  TimerTickPayload,
  TourStageBounds,
  VisualRect,
  WindowSurface
} from '../types/domain';
import {
  CAPSULE_DEFAULT_HEIGHT,
  CAPSULE_DEFAULT_WIDTH,
  getEffectiveCapsuleSize
} from '../motion/capsuleLayout';
import { clampFocusMin, dateToStatDay } from '../utils/format';
import {
  DEMO_TASK_CLEAR_ID,
  DEMO_TASK_CLEAR_NAME,
  DEMO_TASK_EXTRA_ID,
  DEMO_TASK_VAGUE_ID,
  DEMO_TASK_VAGUE_NAME
} from './steps';

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];

export interface TourSandboxCallbacks {
  onTick: (payload: TimerTickPayload) => void;
  onTaskSelected?: (taskId: number | null) => void;
  onFocusMinChanged?: (minutes: number) => void;
  onFocusStarted?: () => void;
  onLaterAdded?: (text: string) => void;
  onVisibilityChanged?: (visible: boolean) => void;
  onBreakExtended?: (deltaMin: number) => void;
  onBreakCycleFinished?: () => void;
}

/**
 * 100% isolated in-memory backend active ONLY during Interactive Product Tour.
 * Never touches real SQLite, real Rust PomodoroEngine, real tasks, sessions, or user settings.
 */
export class TourSandboxBackend {
  private nextId = 9500;
  private settings: AppSettings;
  private tasks: TaskItem[];
  private laterItems: LaterItem[];
  private sessions: FocusSession[];
  private runtime: RuntimeSnapshot;
  private effectiveHotkey: string;
  private version: string;
  private timerHandle: ReturnType<typeof setInterval> | null = null;
  private lastEpoch = Date.now();
  private capsuleAnchor: VisualRect | null = null;
  private lastDeletedSession: { session: FocusSession; deletedAtMs: number } | null = null;

  constructor(
    baseSnapshot: BootstrapState,
    private readonly cb: TourSandboxCallbacks
  ) {
    this.version = baseSnapshot.version;
    this.effectiveHotkey = baseSnapshot.effectiveHotkey;

    // Mirror user's visual theme & audio preferences read-only; force clean predictable tour defaults.
    this.settings = {
      ...baseSnapshot.settings,
      focusMin: 25,
      shortBreakMin: 5,
      longBreakMin: 20,
      cyclesPerLong: 4,
      strictMode: false,
      autoEnterBreak: true,
      autoStartFocus: false,
      autoCapsule: true,
      capsuleShowTime: true,
      capsuleShowProgress: true,
      capsuleWidth: CAPSULE_DEFAULT_WIDTH,
      capsuleHeight: CAPSULE_DEFAULT_HEIGHT,
      capsuleCustomSize: false,
      pauseWarningCardEnabled: false
    };

    const now = Date.now();
    const today = dateToStatDay(new Date(now));

    this.tasks = [
      {
        id: DEMO_TASK_VAGUE_ID,
        name: DEMO_TASK_VAGUE_NAME,
        note: '想一想，今天先复习哪一部分？',
        sortOrder: 0,
        done: false,
        donePomo: 0,
        actualSec: 0,
        pausedSec: 0,
        createdAt: now - 3600_000,
        updatedAt: now - 3600_000,
        completedAt: null,
        subs: []
      },
      {
        id: DEMO_TASK_CLEAR_ID,
        name: DEMO_TASK_CLEAR_NAME,
        note: '先读一遍，再合上书试着默写。',
        sortOrder: 1,
        done: false,
        donePomo: 0,
        actualSec: 0,
        pausedSec: 0,
        createdAt: now - 1800_000,
        updatedAt: now - 1800_000,
        completedAt: null,
        subs: [
          {
            id: 9101,
            taskId: DEMO_TASK_CLEAR_ID,
            text: '读一遍单词和例句',
            done: false,
            sortOrder: 0
          },
          {
            id: 9102,
            taskId: DEMO_TASK_CLEAR_ID,
            text: '合上书默写一遍',
            done: false,
            sortOrder: 1
          }
        ]
      },
      {
        id: DEMO_TASK_EXTRA_ID,
        name: '读完课文第一段',
        note: '',
        sortOrder: 2,
        done: false,
        donePomo: 1,
        actualSec: 1500,
        pausedSec: 0,
        createdAt: now - 7200_000,
        updatedAt: now - 7200_000,
        completedAt: null,
        subs: []
      }
    ];

    this.laterItems = [];
    this.sessions = [
      {
        id: 9201,
        taskId: DEMO_TASK_EXTRA_ID,
        taskTitleSnapshot: '读完课文第一段',
        kind: 'focus',
        status: 'completed',
        source: 'timer',
        statDay: today,
        startedAt: now - 3600_000,
        endedAt: now - 2100_000,
        targetSec: 1500,
        actualSec: 1500,
        pausedSec: 0,
        pauseCount: 0,
        pomoCredit: 1,
        note: '练习用的记录'
      }
    ];

    this.runtime = {
      state: 'IDLE',
      surface: 'standard',
      capsuleVisible: true,
      preBreakSurface: 'standard',
      currentTaskId: DEMO_TASK_VAGUE_ID,
      cycleIndex: 0,
      phaseToken: 1,
      completedToken: 0,
      targetSec: 25 * 60,
      confirmedSec: 0,
      segmentConfirmedSec: 0,
      pausedSec: 0,
      taskPausedSec: 0,
      pauseCount: 0,
      startedAtMs: null,
      segmentStartedAtMs: null,
      lastBreakKind: 'short'
    };

    this.startTicker();
  }

  private startTicker(): void {
    this.stopTicker();
    this.lastEpoch = Date.now();
    this.timerHandle = setInterval(() => {
      const now = Date.now();
      const dt = Math.max(0, (now - this.lastEpoch) / 1000);
      this.lastEpoch = now;
      if (
        this.runtime.state === 'FOCUSING' ||
        this.runtime.state === 'OVERLEARNING' ||
        this.runtime.state === 'SHORT_BREAK' ||
        this.runtime.state === 'LONG_BREAK'
      ) {
        // Keep demo countdown gently ticking without auto-expiring mid-explanation.
        const maxDemoElapsed = Math.max(0, this.runtime.targetSec - 15);
        this.runtime.confirmedSec = Math.min(maxDemoElapsed, this.runtime.confirmedSec + dt);
        this.cb.onTick({
          phaseToken: this.runtime.phaseToken,
          confirmedSec: this.runtime.confirmedSec,
          pausedSec: this.runtime.pausedSec,
          taskPausedSec: this.runtime.taskPausedSec,
          targetSec: this.runtime.targetSec
        });
      } else if (this.runtime.state === 'PAUSED') {
        this.runtime.pausedSec += dt;
        this.runtime.taskPausedSec += dt;
        this.cb.onTick({
          phaseToken: this.runtime.phaseToken,
          confirmedSec: this.runtime.confirmedSec,
          pausedSec: this.runtime.pausedSec,
          taskPausedSec: this.runtime.taskPausedSec,
          targetSec: this.runtime.targetSec
        });
      }
    }, 300);
  }

  public stopTicker(): void {
    if (this.timerHandle !== null) {
      clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  }

  public destroy(): void {
    this.stopTicker();
  }

  private computeStats(): StatsSummary {
    const todayKey = dateToStatDay(new Date());
    const focus = this.sessions.filter((s) => s.kind === 'focus');
    const todayFocus = focus.filter((s) => s.statDay === todayKey);
    const todaySec = todayFocus
      .filter((s) => s.status === 'completed' || s.status === 'early_done')
      .reduce((acc, s) => acc + s.actualSec, 0);
    const todayPomos = todayFocus.reduce((acc, s) => acc + s.pomoCredit, 0);
    const bars = [];
    const weekKeys = new Set<number>();
    for (let daysAgo = 6; daysAgo >= 0; daysAgo--) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - daysAgo);
      const k = dateToStatDay(d);
      weekKeys.add(k);
      const dayFocus = focus.filter((s) => s.statDay === k);
      const dayValid = dayFocus.filter((s) => s.status === 'completed' || s.status === 'early_done');
      const pomos = dayFocus.reduce((acc, s) => acc + s.pomoCredit, 0);
      const focusSec = dayValid.reduce((acc, s) => acc + s.actualSec, 0);
      bars.push({
        statDay: k,
        label: daysAgo === 0 ? '今' : (WEEKDAYS_ZH[d.getDay()] ?? ''),
        pomos,
        focusSec,
        validCount: dayValid.length,
        isToday: daysAgo === 0
      });
    }
    const weekSec = focus
      .filter(
        (s) => weekKeys.has(s.statDay) && (s.status === 'completed' || s.status === 'early_done')
      )
      .reduce((acc, s) => acc + s.actualSec, 0);
    return { todaySec, todayPomos, weekSec, bars };
  }

  public snapshot(): BootstrapState {
    return {
      version: this.version,
      settings: { ...this.settings },
      tasks: this.tasks.map((t) => ({ ...t, subs: t.subs.map((s) => ({ ...s })) })),
      laterItems: this.laterItems.map((l) => ({ ...l })),
      sessions: this.sessions.map((s) => ({ ...s })),
      runtime: { ...this.runtime },
      stats: this.computeStats(),
      effectiveHotkey: this.effectiveHotkey,
      recoveryNotice: null
    };
  }

  /* ---------- Tour Step State Helpers (Never touches real DB) ---------- */
  public setIdleStandard(useClearTask: boolean): BootstrapState {
    this.runtime.state = 'IDLE';
    this.runtime.surface = 'standard';
    this.runtime.capsuleVisible = true;
    this.runtime.confirmedSec = 0;
    this.runtime.pausedSec = 0;
    this.runtime.pauseCount = 0;
    this.runtime.targetSec = this.settings.focusMin * 60;
    if (useClearTask) {
      this.runtime.currentTaskId = DEMO_TASK_CLEAR_ID;
    }
    return this.snapshot();
  }

  public ensureFocusingCapsule(): BootstrapState {
    if (this.runtime.state === 'FOCUSING' && this.runtime.surface === 'capsule') {
      this.runtime.capsuleVisible = true;
      return this.snapshot();
    }
    this.runtime.currentTaskId = DEMO_TASK_CLEAR_ID;
    this.runtime.state = 'FOCUSING';
    this.runtime.surface = 'capsule';
    this.runtime.capsuleVisible = true;
    this.runtime.targetSec = this.settings.focusMin * 60;
    this.runtime.confirmedSec = 0;
    this.runtime.phaseToken += 1;
    this.lastEpoch = Date.now();
    return this.snapshot();
  }

  public enterShortBreakDemo(): BootstrapState {
    this.runtime.currentTaskId = DEMO_TASK_CLEAR_ID;
    this.runtime.state = 'SHORT_BREAK';
    this.runtime.surface = 'rest';
    this.runtime.capsuleVisible = true;
    this.runtime.lastBreakKind = 'short';
    this.runtime.cycleIndex = Math.max(1, this.runtime.cycleIndex);
    this.runtime.targetSec = this.settings.shortBreakMin * 60;
    this.runtime.confirmedSec = 6;
    this.runtime.phaseToken += 1;
    this.lastEpoch = Date.now();
    return this.snapshot();
  }

  public enterBreakDoneDemo(): BootstrapState {
    this.runtime.currentTaskId = DEMO_TASK_CLEAR_ID;
    this.runtime.state = 'BREAK_DONE';
    this.runtime.surface = 'rest';
    this.runtime.capsuleVisible = true;
    this.runtime.lastBreakKind = 'short';
    this.runtime.cycleIndex = Math.max(1, this.runtime.cycleIndex);
    this.runtime.targetSec = this.settings.shortBreakMin * 60;
    this.runtime.confirmedSec = this.runtime.targetSec;
    return this.snapshot();
  }

  public setCapsuleVisible(visible: boolean): BootstrapState {
    this.runtime.capsuleVisible = visible;
    this.cb.onVisibilityChanged?.(visible);
    return this.snapshot();
  }

  public getRuntime(): RuntimeSnapshot {
    return { ...this.runtime };
  }

  public getSettings(): AppSettings {
    return { ...this.settings };
  }

  /* ---------- Full AppIpcClient Adapter (100% Memory-Isolated) ---------- */
  public asIpcClient(): AppIpcClient {
    return {
      getBootstrapState: async () => this.snapshot(),

      startFocus: async (taskId?: number | null) => {
        if (taskId !== undefined) this.runtime.currentTaskId = taskId;
        if (this.runtime.currentTaskId === DEMO_TASK_VAGUE_ID) {
          this.runtime.currentTaskId = DEMO_TASK_CLEAR_ID;
        }
        this.runtime.state = 'FOCUSING';
        this.runtime.surface = 'capsule';
        this.runtime.capsuleVisible = true;
        this.runtime.phaseToken += 1;
        this.runtime.targetSec = this.settings.focusMin * 60;
        this.runtime.confirmedSec = 0;
        this.runtime.pausedSec = 0;
        this.runtime.pauseCount = 0;
        this.runtime.startedAtMs = Date.now();
        this.lastEpoch = Date.now();
        this.cb.onFocusStarted?.();
        return this.snapshot();
      },

      pauseFocus: async () => {
        if (this.runtime.state === 'FOCUSING') {
          this.runtime.state = 'PAUSED';
          this.runtime.pauseCount += 1;
          this.lastEpoch = Date.now();
        }
        return this.snapshot();
      },

      resumeFocus: async () => {
        if (this.runtime.state === 'PAUSED') {
          this.runtime.state = 'FOCUSING';
          this.lastEpoch = Date.now();
        }
        return this.snapshot();
      },

      adjustActiveFocus: async (deltaMin: number) => {
        const minAllowed = Math.max(5, Math.ceil((this.runtime.confirmedSec + 30) / 60));
        const curMin = Math.round(this.runtime.targetSec / 60);
        const targetMin = Math.max(minAllowed, Math.min(90, curMin + deltaMin));
        this.runtime.targetSec = targetMin * 60;
        return { targetMin, state: this.snapshot() };
      },

      requestFinishFocus: async (): Promise<{ result: FinishRequestOutcome; state: BootstrapState }> => {
        return {
          result: {
            outcome: 'confirm_required',
            elapsedMin: 18,
            segmentElapsedMin: 18,
            remainingMin: 7,
            hasPriorSegment: false
          },
          state: this.snapshot()
        };
      },

      confirmFinishFocus: async (choice: 'overlearn' | 'early_break' | 'early_idle') => {
        if (choice === 'overlearn') {
          this.runtime.state = 'OVERLEARNING';
          return this.snapshot();
        }
        if (choice === 'early_break') {
          return this.enterShortBreakDemo();
        }
        return this.setIdleStandard(true);
      },

      finishOverlearning: async () => this.setIdleStandard(true),
      abortFocus: async () => this.setIdleStandard(true),
      completeCurrentTaskQuick: async () => ({
        result: {
          completedTaskId: this.runtime.currentTaskId ?? 0,
          completedTaskName: '',
          nextTaskId: this.runtime.currentTaskId,
          exitedPause: false,
          lowRemaining: false,
          canUndo: false
        },
        state: this.snapshot()
      }),
      undoQuickComplete: async () => ({ undone: false, state: this.snapshot() }),
      resetActiveRound: async () => ({
        result: { preservedMin: 0 },
        state: this.setIdleStandard(true)
      }),

      extendBreak: async (deltaMin: number) => {
        const maxSec = 60 * 60;
        this.runtime.targetSec = Math.min(maxSec, this.runtime.targetSec + deltaMin * 60);
        this.cb.onBreakExtended?.(deltaMin);
        return { targetSec: this.runtime.targetSec, state: this.snapshot() };
      },

      skipBreak: async () => {
        this.cb.onBreakCycleFinished?.();
        return this.setIdleStandard(true);
      },

      startNextFromBreakDone: async () => {
        this.cb.onBreakCycleFinished?.();
        return this.setIdleStandard(true);
      },

      createTask: async (name: string, note: string, subs: string[]) => {
        const id = ++this.nextId;
        const nowMs = Date.now();
        this.tasks.unshift({
          id,
          name: name.trim(),
          note: note.trim(),
          sortOrder: 0,
          done: false,
          donePomo: 0,
          actualSec: 0,
          pausedSec: 0,
          createdAt: nowMs,
          updatedAt: nowMs,
          completedAt: null,
          subs: subs.map((text, idx) => ({ id: ++this.nextId, taskId: id, text, done: false, sortOrder: idx }))
        });
        this.runtime.currentTaskId = id;
        this.cb.onTaskSelected?.(id);
        return this.snapshot();
      },

      updateTask: async (id: number, name: string, note: string, subs: string[]) => {
        const t = this.tasks.find((x) => x.id === id);
        if (t) {
          t.name = name.trim();
          t.note = note.trim();
          t.subs = subs.map((text, idx) => ({ id: ++this.nextId, taskId: id, text, done: false, sortOrder: idx }));
        }
        return this.snapshot();
      },

      toggleTaskDone: async (id: number) => {
        const t = this.tasks.find((x) => x.id === id);
        if (t) t.done = !t.done;
        return this.snapshot();
      },

      toggleSubstep: async (taskId: number, subId: number) => {
        const t = this.tasks.find((x) => x.id === taskId);
        const s = t?.subs.find((x) => x.id === subId);
        if (s) s.done = !s.done;
        return this.snapshot();
      },

      deleteTask: async (id: number) => {
        this.tasks = this.tasks.filter((t) => t.id !== id);
        if (this.runtime.currentTaskId === id) {
          this.runtime.currentTaskId = this.tasks[0]?.id ?? null;
        }
        return this.snapshot();
      },

      selectCurrentTask: async (taskId: number | null) => {
        this.runtime.currentTaskId = taskId;
        this.cb.onTaskSelected?.(taskId);
        return this.snapshot();
      },

      addLaterItem: async (text: string) => {
        const clean = text.trim();
        this.laterItems.unshift({ id: ++this.nextId, text: clean, createdAt: Date.now() });
        this.cb.onLaterAdded?.(clean);
        return this.snapshot();
      },

      promoteLaterToTask: async (id: number) => {
        const idx = this.laterItems.findIndex((l) => l.id === id);
        if (idx >= 0) {
          const [item] = this.laterItems.splice(idx, 1);
          if (item) {
            const tid = ++this.nextId;
            this.tasks.unshift({
              id: tid,
              name: item.text,
              note: '',
              sortOrder: 0,
              done: false,
              donePomo: 0,
              actualSec: 0,
              pausedSec: 0,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              completedAt: null,
              subs: []
            });
          }
        }
        return this.snapshot();
      },

      deleteLaterItem: async (id: number) => {
        this.laterItems = this.laterItems.filter((l) => l.id !== id);
        return this.snapshot();
      },

      createManualSession: async (
        taskId: number | null,
        minutes: number,
        note: string,
        endedAtMs?: number | null
      ) => {
        const mins = Math.max(5, Math.min(180, Math.round(minutes)));
        const nowMs = Date.now();
        const endMs = endedAtMs ? Math.min(nowMs, endedAtMs) : nowMs;
        const startMs = Math.max(0, endMs - mins * 60_000);
        const task = taskId ? this.tasks.find((t) => t.id === taskId) ?? null : null;
        this.lastDeletedSession = null;
        this.sessions.unshift({
          id: ++this.nextId,
          taskId: task ? task.id : null,
          taskTitleSnapshot: task ? task.name : '自由专注',
          kind: 'focus',
          status: 'completed',
          source: 'manual',
          statDay: dateToStatDay(new Date(endMs)),
          startedAt: startMs,
          endedAt: endMs,
          targetSec: mins * 60,
          actualSec: mins * 60,
          pausedSec: 0,
          pauseCount: 0,
          pomoCredit: 0,
          note: note.trim().slice(0, 200)
        });
        this.sessions.sort((a, b) => b.endedAt - a.endedAt || b.id - a.id);
        if (task) task.actualSec += mins * 60;
        return this.snapshot();
      },

      updateSessionNote: async (id: number, note: string) => {
        const s = this.sessions.find((x) => x.id === id);
        if (s) s.note = note.trim().slice(0, 200);
        return this.snapshot();
      },

      deleteSession: async (id: number) => {
        const idx = this.sessions.findIndex((x) => x.id === id);
        if (idx >= 0) {
          const [removed] = this.sessions.splice(idx, 1);
          if (removed) {
            this.lastDeletedSession = { session: { ...removed }, deletedAtMs: Date.now() };
            if (removed.taskId !== null) {
              const t = this.tasks.find((x) => x.id === removed.taskId);
              if (t && (removed.status === 'completed' || removed.status === 'early_done')) {
                t.donePomo = Math.max(0, t.donePomo - removed.pomoCredit);
                t.actualSec = Math.max(0, t.actualSec - removed.actualSec);
              }
            }
          }
        }
        return this.snapshot();
      },

      restoreDeletedSession: async () => {
        const backup = this.lastDeletedSession;
        this.lastDeletedSession = null;
        if (!backup || Date.now() - backup.deletedAtMs > 15_000) {
          return { restored: false, state: this.snapshot() };
        }
        const orig = backup.session;
        const t = orig.taskId !== null ? this.tasks.find((x) => x.id === orig.taskId) ?? null : null;
        const restored: FocusSession = { ...orig, id: ++this.nextId, taskId: t ? t.id : null };
        this.sessions.unshift(restored);
        this.sessions.sort((a, b) => b.endedAt - a.endedAt || b.id - a.id);
        if (t && (restored.status === 'completed' || restored.status === 'early_done')) {
          t.donePomo += restored.pomoCredit;
          t.actualSec += restored.actualSec;
        }
        return { restored: true, state: this.snapshot() };
      },

      getStatsSummary: async () => this.computeStats(),

      queryFocusSessions: async (params?: {
        limit?: number;
        offset?: number;
        filter?: SessionFilter;
      }): Promise<SessionPageDto> => {
        const limit = Math.max(1, Math.min(200, params?.limit ?? 40));
        const offset = Math.max(0, params?.offset ?? 0);
        const validOnly = params?.filter === 'valid';
        const allFocus = this.sessions
          .filter((s) => s.kind === 'focus')
          .sort((a, b) => b.endedAt - a.endedAt || b.id - a.id);
        const filtered = validOnly
          ? allFocus.filter((s) => s.status === 'completed' || s.status === 'early_done')
          : allFocus;
        const items = filtered.slice(offset, offset + limit).map((s) => ({ ...s }));
        const dayTotals: Record<string, number> = {};
        for (const item of items) {
          const key = String(item.statDay);
          if (!(key in dayTotals)) {
            dayTotals[key] = allFocus
              .filter(
                (x) =>
                  x.statDay === item.statDay &&
                  (x.status === 'completed' || x.status === 'early_done')
              )
              .reduce((acc, x) => acc + x.actualSec, 0);
          }
        }
        return {
          items,
          total: filtered.length,
          hasMore: offset + items.length < filtered.length,
          dayTotals
        };
      },

      updateSettings: async (
        patch: Partial<AppSettings>
      ): Promise<{ result: SettingsUpdateResult; state: BootstrapState }> => {
        const prevMin = this.settings.focusMin;
        Object.assign(this.settings, patch);
        this.settings.focusMin = clampFocusMin(this.settings.focusMin);
        if (this.runtime.state === 'IDLE') {
          this.runtime.targetSec = this.settings.focusMin * 60;
        }
        if (patch.focusMin !== undefined && this.settings.focusMin !== prevMin) {
          this.cb.onFocusMinChanged?.(this.settings.focusMin);
        }
        return {
          result: {
            settings: { ...this.settings },
            effectiveHotkey: this.effectiveHotkey,
            hotkeyFallbackUsed: false
          },
          state: this.snapshot()
        };
      },

      resetWindowPositions: async () => this.snapshot(),
      resetCapsuleSize: async () => this.snapshot(),
      openDataDir: async () => {},

      setSurface: async (surface: WindowSurface) => {
        if (surface === 'standard' && this.runtime.state === 'BREAK_DONE') {
          this.cb.onBreakCycleFinished?.();
          return this.setIdleStandard(true);
        }
        this.runtime.surface = surface;
        this.runtime.capsuleVisible = true;
        return this.snapshot();
      },

      prepareMorphCanvas: async (targetStandardHeight?: number): Promise<MorphCanvas> => {
        const winEl = document.getElementById('floatWindow')!;
        const r = winEl.getBoundingClientRect();
        const from: VisualRect = { x: r.x, y: r.y, w: r.width, h: r.height };
        if (winEl.dataset.surface === 'capsule') this.capsuleAnchor = from;

        const capSize = getEffectiveCapsuleSize(this.settings);
        const w = this.runtime.surface === 'capsule' ? capSize.width : 376;
        const h =
          this.runtime.surface === 'capsule'
            ? capSize.height
            : this.runtime.surface === 'rest'
              ? 344
              : Math.max(160, Math.min(560, targetStandardHeight ?? 450));

        const margin = 16;
        const maxX = Math.max(margin, innerWidth - w - margin);
        const maxY = Math.max(margin, innerHeight - h - margin);
        const uX = Math.max(0, Math.min(1, from.x / Math.max(1, innerWidth - from.w)));
        const uY = Math.max(0, Math.min(1, from.y / Math.max(1, innerHeight - from.h)));

        let to: VisualRect;
        if (this.runtime.surface === 'capsule' && this.capsuleAnchor) {
          to = {
            x: Math.max(margin, Math.min(maxX, this.capsuleAnchor.x)),
            y: Math.max(margin, Math.min(maxY, this.capsuleAnchor.y)),
            w,
            h
          };
        } else {
          to = {
            x: Math.max(margin, Math.min(maxX, uX * Math.max(0, innerWidth - w))),
            y: Math.max(margin, Math.min(maxY, uY * Math.max(0, innerHeight - h))),
            w,
            h
          };
        }

        to.x = Math.round(to.x);
        to.y = Math.round(to.y);
        const canvas: VisualRect = { x: 0, y: 0, w: innerWidth, h: innerHeight };
        return { id: 1, canvas, from, to, work: canvas, dpiScale: 1, surface: this.runtime.surface };
      },

      presentMorphCanvas: async () => {},
      revealMorphFrame: async () => {},
      commitMorphCanvas: async () => {},
      syncStandardHeight: async () => {},

      hideWindow: async () => {
        this.setCapsuleVisible(false);
      },

      showWindow: async () => {
        this.setCapsuleVisible(true);
      },

      beginWindowDrag: async () => {},
      stepWindowDrag: async () => ({ x: 0, y: 0 }),
      endWindowDrag: async () => {},
      beginCapsuleResize: async (_edge: ResizeEdge): Promise<ResizeCanvas | null> => null,
      stepCapsuleResize: async (): Promise<ResizeStep> => ({
        width: CAPSULE_DEFAULT_WIDTH,
        height: CAPSULE_DEFAULT_HEIGHT
      }),
      endCapsuleResize: async () => this.snapshot(),

      expandSlipBounds: async (open: boolean) => {
        if (!open) return false;
        const r = document.getElementById('floatWindow')?.getBoundingClientRect();
        if (!r) return false;
        return innerHeight - r.bottom < 64 && r.top > innerHeight - r.bottom;
      },
      setPauseWarningCardBounds: async () => false,

      showAuxTooltip: async () => {},
      hideAuxTooltip: async () => {},
      showAuxToast: async () => {},
      hideAuxToast: async () => {},
      showCapsuleContextMenu: async () => {},
      enterTourStage: async (): Promise<TourStageBounds> => ({
        appX: 0,
        appY: 0,
        stageW: innerWidth,
        stageH: innerHeight
      }),
      exitTourStage: async () => {},
      logFrontendError: async () => {},

      onTimerTick: async () => () => {},
      onStateSnapshot: async () => () => {},
      onWindowEnvironmentChanged: async () => () => {},
      onFocusCompleted: async () => () => {},
      onBreakEnded: async () => () => {},
      onSleepPauseIgnored: async () => () => {},
      onToast: async () => () => {},
      onTrayToggleVisible: async () => () => {},
      onTrayTogglePause: async () => () => {},
      onContextAction: async () => () => {},
      onTourToggleVisible: async () => () => {},
      onTourShowWindow: async () => () => {}
    };
  }
}
