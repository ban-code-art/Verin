import type {
  AppSettings,
  BootstrapState,
  FinishRequestOutcome,
  FocusSession,
  LaterItem,
  MorphCanvas,
  QuickCompleteOutcome,
  ResetRoundOutcome,
  ResizeCanvas,
  ResizeEdge,
  ResizeStep,
  SessionFilter,
  SessionPageDto,
  VisualRect,
  RuntimeSnapshot,
  SettingsUpdateResult,
  StatsSummary,
  TaskItem,
  TimerTickPayload,
  TourStageBounds,
  WindowSurface
} from '../types/domain';
import {
  CAPSULE_DEFAULT_HEIGHT,
  CAPSULE_DEFAULT_WIDTH,
  CAPSULE_MAX_HEIGHT,
  CAPSULE_MAX_WIDTH,
  CAPSULE_MIN_HEIGHT,
  CAPSULE_MIN_WIDTH,
  getEffectiveCapsuleSize
} from '../motion/capsuleLayout';
import { clampFocusMin, dateToStatDay } from '../utils/format';

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];

type TickCb = (payload: TimerTickPayload) => void;
type SnapCb = (state: BootstrapState) => void;
type FocusCompCb = (payload: { breakKind: 'short' | 'long'; autoEnterBreak: boolean; fromHidden: boolean }) => void;
type BreakEndCb = (payload: { wasLong: boolean }) => void;

/**
 * Standalone Browser Preview Adapter (ONLY active when running outside Tauri WebView2).
 * Mirrors Rust core semantics cleanly for `pnpm dev` and headless Edge visual regression.
 */
export function createMockBackend() {
  let capsulePosition: VisualRect | null = null;
  let nextId = 100;
  const now = Date.now();
  const today = dateToStatDay(new Date(now));

  const settings: AppSettings = {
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
    pauseWarningCardEnabled: true,
    soundEnabled: true,
    soundVolume: 72,
    soundProfile: 'bell',
    theme: 'day',
    pinned: true,
    hoverScheme: 'dock',
    morphScheme: 'unfurl',
    autoStartOs: false,
    globalHotkey: 'Alt+H'
  };

  let tasks: TaskItem[] = [
    {
      id: 1,
      name: '精读操作系统虚拟内存与多级页表',
      note: '重点理解 TLB 命中与缺页中断处理流程',
      sortOrder: 1,
      done: false,
      donePomo: 2,
      actualSec: 3000,
      pausedSec: 0,
      createdAt: now - 3600_000,
      updatedAt: now - 1800_000,
      completedAt: null,
      subs: [
        { id: 11, taskId: 1, text: '梳理页表项 PTE 结构', done: true, sortOrder: 0 },
        { id: 12, taskId: 1, text: '整理工作集与页面置换算法', done: false, sortOrder: 1 }
      ]
    },
    {
      id: 2,
      name: '调通 LangChain Agent 工具调用链路',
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
    },
    {
      id: 3,
      name: '复习 JVM G1 垃圾回收调优参数',
      note: '',
      sortOrder: 3,
      done: false,
      donePomo: 0,
      actualSec: 0,
      pausedSec: 0,
      createdAt: now - 86400_000,
      updatedAt: now - 86400_000,
      completedAt: null,
      subs: []
    }
  ];

  let laterItems: LaterItem[] = [
    { id: 901, text: '16:30 回复导师确认组会时间', createdAt: now - 600_000 }
  ];

  let sessions: FocusSession[] = [
    {
      id: 10,
      taskId: 1,
      taskTitleSnapshot: '精读操作系统虚拟内存与多级页表',
      kind: 'focus',
      status: 'completed',
      source: 'timer',
      statDay: today,
      startedAt: now - 5400_000,
      endedAt: now - 3900_000,
      targetSec: 1500,
      actualSec: 1500,
      pausedSec: 0,
      pauseCount: 0,
      pomoCredit: 1,
      note: '画完了两级页表地址翻译图'
    },
    {
      id: 11,
      taskId: 1,
      taskTitleSnapshot: '精读操作系统虚拟内存与多级页表',
      kind: 'focus',
      status: 'completed',
      source: 'timer',
      statDay: today,
      startedAt: now - 3300_000,
      endedAt: now - 1800_000,
      targetSec: 1500,
      actualSec: 1500,
      pausedSec: 120,
      pauseCount: 1,
      pomoCredit: 1,
      note: ''
    }
  ];

  const runtime: RuntimeSnapshot = {
    state: 'IDLE',
    surface: 'standard',
    capsuleVisible: true,
    preBreakSurface: 'standard',
    currentTaskId: 1,
    cycleIndex: 2,
    phaseToken: 1,
    completedToken: 0,
    targetSec: 1500,
    confirmedSec: 0,
    segmentConfirmedSec: 0,
    pausedSec: 0,
    taskPausedSec: 0,
    pauseCount: 0,
    startedAtMs: null,
    segmentStartedAtMs: null,
    lastBreakKind: 'short'
  };

  interface MockUndoSnap {
    taskId: number;
    previousPhase: RuntimeSnapshot['state'];
    previousSurface: RuntimeSnapshot['surface'];
    previousConfirmedSec: number;
    previousSegmentConfirmedSec: number;
    previousSegmentStartedAtMs: number | null;
    previousPausedSec: number;
    previousTaskPausedSec: number;
    previousPauseCount: number;
    previousTargetSec: number;
    previousStartedAtMs: number | null;
    sliceSessionId: number | null;
    sliceActualSec: number;
  }
  let lastUndo: MockUndoSnap | null = null;
  let lastDeletedSession: { session: FocusSession; deletedAtMs: number } | null = null;
  let warningOrigin: { wasVisible: boolean } | null = null;

  const tickCbs = new Set<TickCb>();
  const snapCbs = new Set<SnapCb>();
  const focusCompCbs = new Set<FocusCompCb>();
  const breakEndCbs = new Set<BreakEndCb>();

  let lastEpoch = Date.now();

  function computeStats(): StatsSummary {
    const todayKey = dateToStatDay(new Date());
    const focus = sessions.filter((s) => s.kind === 'focus');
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
      .filter((s) => weekKeys.has(s.statDay) && (s.status === 'completed' || s.status === 'early_done'))
      .reduce((acc, s) => acc + s.actualSec, 0);

    return { todaySec, todayPomos, weekSec, bars };
  }

  function snapshot(): BootstrapState {
    return {
      version: '1.0.3',
      settings: { ...settings },
      tasks: tasks.map((t) => ({ ...t, subs: t.subs.map((s) => ({ ...s })) })),
      laterItems: laterItems.map((l) => ({ ...l })),
      sessions: sessions.map((s) => ({ ...s })),
      runtime: { ...runtime },
      stats: computeStats(),
      effectiveHotkey: settings.globalHotkey,
      recoveryNotice: null
    };
  }

  function persistTaskPause(): void {
    if (runtime.currentTaskId !== null) {
      const t = tasks.find((x) => x.id === runtime.currentTaskId);
      if (t) t.pausedSec = Math.max(0, runtime.taskPausedSec);
    }
  }

  function syncTaskPause(): void {
    if (runtime.currentTaskId !== null) {
      const t = tasks.find((x) => x.id === runtime.currentTaskId);
      runtime.taskPausedSec = t ? Math.max(0, t.pausedSec) : 0;
    } else if (
      runtime.state === 'FOCUSING' ||
      runtime.state === 'PAUSED' ||
      runtime.state === 'OVERLEARNING'
    ) {
      runtime.taskPausedSec = runtime.pausedSec;
    } else {
      runtime.taskPausedSec = 0;
    }
  }

  function recordSession(
    kind: FocusSession['kind'],
    status: FocusSession['status'],
    actualSec: number,
    pomoCredit: number,
    source: FocusSession['source'] = 'timer',
    taskIdOverride?: number | null,
    note = '',
    startedAtOverride?: number,
    endedAtOverride?: number,
    targetSecOverride?: number
  ): FocusSession {
    const tid = taskIdOverride !== undefined ? taskIdOverride : runtime.currentTaskId;
    const task = tid ? tasks.find((t) => t.id === tid) ?? null : null;
    const endMs = endedAtOverride ?? Date.now();
    const startMs =
      startedAtOverride ??
      runtime.segmentStartedAtMs ??
      runtime.startedAtMs ??
      endMs - Math.round(actualSec) * 1000;
    const entry: FocusSession = {
      id: ++nextId,
      taskId: task ? task.id : null,
      taskTitleSnapshot: task ? task.name : '自由专注',
      kind,
      status,
      source,
      statDay: dateToStatDay(new Date(endMs)),
      startedAt: startMs,
      endedAt: endMs,
      targetSec: targetSecOverride ?? runtime.targetSec,
      actualSec: Math.round(actualSec),
      pausedSec: source === 'manual' ? 0 : Math.round(runtime.pausedSec),
      pauseCount: source === 'manual' ? 0 : runtime.pauseCount,
      pomoCredit,
      note
    };
    sessions.unshift(entry);
    sessions.sort((a, b) => b.endedAt - a.endedAt || b.id - a.id);
    if (task && kind === 'focus') {
      if (status === 'completed') {
        task.donePomo += pomoCredit;
        task.actualSec += Math.round(actualSec);
      } else if (status === 'early_done') {
        task.actualSec += Math.round(actualSec);
      }
    }
    return entry;
  }

  function ensureOpenTask(): void {
    const cur = tasks.find((t) => t.id === runtime.currentTaskId && !t.done);
    if (!cur) {
      const first = tasks.find((t) => !t.done) ?? null;
      runtime.currentTaskId = first ? first.id : null;
    }
    syncTaskPause();
  }

  setInterval(() => {
    const tNow = Date.now();
    const dt = Math.max(0, (tNow - lastEpoch) / 1000);
    lastEpoch = tNow;
    if (
      runtime.state === 'FOCUSING' ||
      runtime.state === 'OVERLEARNING' ||
      runtime.state === 'SHORT_BREAK' ||
      runtime.state === 'LONG_BREAK'
    ) {
      runtime.confirmedSec += dt;
      if (runtime.confirmedSec >= runtime.targetSec) {
        runtime.confirmedSec = runtime.targetSec;
        if (runtime.state === 'FOCUSING' || runtime.state === 'OVERLEARNING') {
          persistTaskPause();
          lastUndo = null;
          const segActual = Math.max(0, runtime.targetSec - runtime.segmentConfirmedSec);
          recordSession('focus', 'completed', segActual, 1);
          ensureOpenTask();
          runtime.cycleIndex = Math.min(settings.cyclesPerLong, runtime.cycleIndex + 1);
          const breakKind: 'short' | 'long' =
            runtime.cycleIndex >= settings.cyclesPerLong ? 'long' : 'short';
          runtime.lastBreakKind = breakKind;
          const fromHidden = !runtime.capsuleVisible;
          runtime.preBreakSurface = fromHidden ? 'hidden' : runtime.surface === 'standard' ? 'standard' : 'capsule';
          if (settings.autoEnterBreak) {
            runtime.state = breakKind === 'long' ? 'LONG_BREAK' : 'SHORT_BREAK';
            runtime.surface = 'rest';
            runtime.capsuleVisible = true;
            runtime.targetSec =
              (breakKind === 'long' ? settings.longBreakMin : settings.shortBreakMin) * 60;
          } else {
            runtime.state = 'IDLE';
            runtime.surface = 'standard';
            runtime.targetSec = settings.focusMin * 60;
          }
          runtime.confirmedSec = 0;
          runtime.segmentConfirmedSec = 0;
          runtime.pausedSec = 0;
          runtime.pauseCount = 0;
          runtime.startedAtMs = Date.now();
          runtime.segmentStartedAtMs = null;
          syncTaskPause();
          const s = snapshot();
          snapCbs.forEach((cb) => cb(s));
          focusCompCbs.forEach((cb) =>
            cb({ breakKind, autoEnterBreak: settings.autoEnterBreak, fromHidden })
          );
        } else {
          const wasLong = runtime.state === 'LONG_BREAK';
          recordSession(wasLong ? 'long_break' : 'short_break', 'completed', runtime.targetSec, 0);
          if (wasLong) runtime.cycleIndex = 0;
          if (settings.autoStartFocus) {
            runtime.state = 'FOCUSING';
            runtime.surface = settings.autoCapsule ? 'capsule' : 'standard';
            runtime.targetSec = settings.focusMin * 60;
            runtime.confirmedSec = 0;
            runtime.segmentConfirmedSec = 0;
            runtime.startedAtMs = Date.now();
            runtime.segmentStartedAtMs = runtime.startedAtMs;
            syncTaskPause();
          } else {
            runtime.state = 'BREAK_DONE';
            runtime.surface = 'rest';
            runtime.confirmedSec = runtime.targetSec;
          }
          const s = snapshot();
          snapCbs.forEach((cb) => cb(s));
          breakEndCbs.forEach((cb) => cb({ wasLong }));
        }
      } else {
        const tp: TimerTickPayload = {
          phaseToken: runtime.phaseToken,
          confirmedSec: runtime.confirmedSec,
          pausedSec: runtime.pausedSec,
          taskPausedSec: runtime.taskPausedSec,
          targetSec: runtime.targetSec
        };
        tickCbs.forEach((cb) => cb(tp));
      }
    } else if (runtime.state === 'PAUSED') {
      runtime.pausedSec += dt;
      runtime.taskPausedSec += dt;
      persistTaskPause();
      const tp: TimerTickPayload = {
        phaseToken: runtime.phaseToken,
        confirmedSec: runtime.confirmedSec,
        pausedSec: runtime.pausedSec,
        taskPausedSec: runtime.taskPausedSec,
        targetSec: runtime.targetSec
      };
      tickCbs.forEach((cb) => cb(tp));
    }
  }, 250);

  return {
    getBootstrapState: async () => snapshot(),

    startFocus: async (taskId?: number | null) => {
      if (runtime.state !== 'IDLE') throw new Error('当前已有计时，请先结束本轮');
      lastUndo = null;
      if (taskId !== undefined) {
        persistTaskPause();
        runtime.currentTaskId = taskId;
      }
      runtime.state = 'FOCUSING';
      runtime.surface = settings.autoCapsule ? 'capsule' : 'standard';
      runtime.capsuleVisible = true;
      runtime.phaseToken += 1;
      runtime.targetSec = settings.focusMin * 60;
      runtime.confirmedSec = 0;
      runtime.segmentConfirmedSec = 0;
      runtime.pausedSec = 0;
      runtime.pauseCount = 0;
      runtime.startedAtMs = Date.now();
      runtime.segmentStartedAtMs = runtime.startedAtMs;
      syncTaskPause();
      lastEpoch = Date.now();
      return snapshot();
    },

    pauseFocus: async () => {
      if (runtime.state === 'OVERLEARNING') {
        throw new Error('复盘收尾阶段不可暂停，可直接结束复盘');
      }
      if (settings.strictMode) throw new Error('STRICT_MODE');
      lastUndo = null;
      if (runtime.state === 'FOCUSING') {
        runtime.state = 'PAUSED';
        runtime.pauseCount += 1;
        lastEpoch = Date.now();
      }
      return snapshot();
    },

    resumeFocus: async () => {
      lastUndo = null;
      if (runtime.state === 'PAUSED') {
        persistTaskPause();
        runtime.state = 'FOCUSING';
        lastEpoch = Date.now();
      }
      return snapshot();
    },

    adjustActiveFocus: async (deltaMin: number) => {
      const minAllowed = Math.max(5, Math.ceil((runtime.confirmedSec + 30) / 60));
      const curMin = Math.round(runtime.targetSec / 60);
      if (minAllowed > 90 || (deltaMin <= 0 && minAllowed >= curMin)) {
        throw new Error('剩余时长不足，无法调整');
      }
      const targetMin = Math.max(minAllowed, Math.min(90, curMin + deltaMin));
      runtime.targetSec = targetMin * 60;
      return { targetMin, state: snapshot() };
    },

    requestFinishFocus: async (): Promise<{ result: FinishRequestOutcome; state: BootstrapState }> => {
      const elapsed = runtime.confirmedSec;
      const segElapsed = Math.max(0, elapsed - runtime.segmentConfirmedSec);
      if (elapsed < 300) {
        lastUndo = null;
        persistTaskPause();
        const cur = tasks.find((t) => t.id === runtime.currentTaskId);
        if (cur) cur.done = true;
        recordSession('focus', 'aborted', Math.floor(segElapsed), 0);
        runtime.state = 'IDLE';
        runtime.surface = 'standard';
        runtime.confirmedSec = 0;
        runtime.segmentConfirmedSec = 0;
        runtime.pausedSec = 0;
        runtime.pauseCount = 0;
        runtime.startedAtMs = null;
        runtime.segmentStartedAtMs = null;
        runtime.targetSec = settings.focusMin * 60;
        ensureOpenTask();
        return { result: { outcome: 'aborted_under_5m' }, state: snapshot() };
      }
      const hasPriorSegment = runtime.segmentConfirmedSec >= 60;
      const segmentElapsedMin = segElapsed < 60 ? 0 : Math.max(1, Math.round(segElapsed / 60));
      return {
        result: {
          outcome: 'confirm_required',
          elapsedMin: Math.max(1, Math.round(elapsed / 60)),
          segmentElapsedMin,
          remainingMin: Math.max(1, Math.ceil((runtime.targetSec - elapsed) / 60)),
          hasPriorSegment
        },
        state: snapshot()
      };
    },

    confirmFinishFocus: async (choice: 'overlearn' | 'early_break' | 'early_idle') => {
      lastUndo = null;
      persistTaskPause();
      const segElapsed = Math.max(0, runtime.confirmedSec - runtime.segmentConfirmedSec);
      const hasPriorSegment = runtime.segmentConfirmedSec >= 60;
      const shouldRecordSegment = !hasPriorSegment || segElapsed >= 60;
      const cur = tasks.find((t) => t.id === runtime.currentTaskId);
      if (cur) cur.done = true;
      if (choice === 'overlearn') {
        runtime.state = 'OVERLEARNING';
      } else if (choice === 'early_break') {
        if (shouldRecordSegment) {
          recordSession('focus', 'early_done', Math.floor(segElapsed), 0);
        }
        ensureOpenTask();
        runtime.state = 'SHORT_BREAK';
        runtime.surface = 'rest';
        runtime.lastBreakKind = 'short';
        runtime.targetSec = settings.shortBreakMin * 60;
        runtime.confirmedSec = 0;
        runtime.segmentConfirmedSec = 0;
        runtime.pausedSec = 0;
        runtime.pauseCount = 0;
        runtime.startedAtMs = Date.now();
        runtime.segmentStartedAtMs = null;
      } else {
        if (shouldRecordSegment) {
          recordSession('focus', 'early_done', Math.floor(segElapsed), 0);
        }
        ensureOpenTask();
        runtime.state = 'IDLE';
        runtime.surface = 'standard';
        runtime.confirmedSec = 0;
        runtime.segmentConfirmedSec = 0;
        runtime.pausedSec = 0;
        runtime.pauseCount = 0;
        runtime.startedAtMs = null;
        runtime.segmentStartedAtMs = null;
        runtime.targetSec = settings.focusMin * 60;
      }
      return snapshot();
    },

    finishOverlearning: async () => {
      lastUndo = null;
      persistTaskPause();
      const segElapsed = Math.max(0, runtime.confirmedSec - runtime.segmentConfirmedSec);
      const hasPriorSegment = runtime.segmentConfirmedSec >= 60;
      if (!hasPriorSegment || segElapsed >= 60) {
        recordSession('focus', 'early_done', Math.floor(segElapsed), 0);
      }
      runtime.state = 'IDLE';
      runtime.surface = 'standard';
      runtime.confirmedSec = 0;
      runtime.segmentConfirmedSec = 0;
      runtime.pausedSec = 0;
      runtime.pauseCount = 0;
      runtime.startedAtMs = null;
      runtime.segmentStartedAtMs = null;
      runtime.targetSec = settings.focusMin * 60;
      ensureOpenTask();
      return snapshot();
    },

    abortFocus: async () => {
      lastUndo = null;
      persistTaskPause();
      const segElapsed = Math.max(0, runtime.confirmedSec - runtime.segmentConfirmedSec);
      recordSession('focus', 'aborted', segElapsed, 0);
      runtime.state = 'IDLE';
      runtime.surface = 'standard';
      runtime.confirmedSec = 0;
      runtime.segmentConfirmedSec = 0;
      runtime.pausedSec = 0;
      runtime.pauseCount = 0;
      runtime.targetSec = settings.focusMin * 60;
      runtime.segmentStartedAtMs = null;
      syncTaskPause();
      return snapshot();
    },

    completeCurrentTaskQuick: async (): Promise<{
      result: QuickCompleteOutcome;
      state: BootstrapState;
    }> => {
      const cur = tasks.find((t) => t.id === runtime.currentTaskId);
      if (!cur) throw new Error('NO_CURRENT_TASK');
      persistTaskPause();
      const nowMs = Date.now();
      const prevPhase = runtime.state;
      const prevSurface = runtime.surface;
      const prevConfirmed = runtime.confirmedSec;
      const prevSegConfirmed = runtime.segmentConfirmedSec;
      const prevSegStarted = runtime.segmentStartedAtMs;
      const prevPaused = runtime.pausedSec;
      const prevTaskPaused = runtime.taskPausedSec;
      const prevPauseCount = runtime.pauseCount;
      const prevTarget = runtime.targetSec;
      const prevStarted = runtime.startedAtMs;

      cur.done = true;
      cur.completedAt = nowMs;

      let sliceSessionId: number | null = null;
      let sliceActualSec = 0;
      if (prevPhase === 'FOCUSING' || prevPhase === 'PAUSED') {
        const segElapsed = Math.max(0, prevConfirmed - prevSegConfirmed);
        if (segElapsed >= 60) {
          sliceActualSec = Math.floor(segElapsed);
          const sess = recordSession(
            'focus',
            'early_done',
            sliceActualSec,
            0,
            'timer',
            cur.id,
            '',
            prevSegStarted ?? prevStarted ?? nowMs - sliceActualSec * 1000
          );
          sliceSessionId = sess.id;
        }
      }

      const nextOpen = tasks.find((t) => !t.done) ?? null;
      runtime.currentTaskId = nextOpen ? nextOpen.id : null;
      let exitedPause = false;
      let lowRemaining = false;

      if (prevPhase === 'FOCUSING') {
        runtime.segmentConfirmedSec = runtime.confirmedSec;
        runtime.segmentStartedAtMs = nowMs;
        runtime.pausedSec = 0;
        runtime.pauseCount = 0;
        syncTaskPause();
        lowRemaining = Math.max(0, runtime.targetSec - runtime.confirmedSec) < 180;
      } else if (prevPhase === 'PAUSED') {
        exitedPause = true;
        runtime.state = 'IDLE';
        runtime.surface = 'standard';
        runtime.capsuleVisible = true;
        runtime.confirmedSec = 0;
        runtime.segmentConfirmedSec = 0;
        runtime.pausedSec = 0;
        runtime.pauseCount = 0;
        runtime.startedAtMs = null;
        runtime.segmentStartedAtMs = null;
        runtime.targetSec = settings.focusMin * 60;
        syncTaskPause();
      } else {
        syncTaskPause();
      }

      lastUndo = {
        taskId: cur.id,
        previousPhase: prevPhase,
        previousSurface: prevSurface,
        previousConfirmedSec: prevConfirmed,
        previousSegmentConfirmedSec: prevSegConfirmed,
        previousSegmentStartedAtMs: prevSegStarted,
        previousPausedSec: prevPaused,
        previousTaskPausedSec: prevTaskPaused,
        previousPauseCount: prevPauseCount,
        previousTargetSec: prevTarget,
        previousStartedAtMs: prevStarted,
        sliceSessionId,
        sliceActualSec
      };

      return {
        result: {
          completedTaskId: cur.id,
          completedTaskName: cur.name,
          nextTaskId: runtime.currentTaskId,
          exitedPause,
          lowRemaining,
          canUndo: true
        },
        state: snapshot()
      };
    },

    undoQuickComplete: async () => {
      if (!lastUndo) return { undone: false, state: snapshot() };
      const u = lastUndo;
      lastUndo = null;
      const task = tasks.find((t) => t.id === u.taskId);
      if (!task) return { undone: false, state: snapshot() };
      task.done = false;
      task.completedAt = null;
      task.pausedSec = u.previousTaskPausedSec;
      if (u.sliceSessionId !== null) {
        sessions = sessions.filter((s) => s.id !== u.sliceSessionId);
        task.actualSec = Math.max(0, task.actualSec - u.sliceActualSec);
      }
      runtime.currentTaskId = task.id;
      runtime.taskPausedSec = u.previousTaskPausedSec;
      if (u.previousPhase === 'FOCUSING' && runtime.state === 'FOCUSING') {
        runtime.segmentConfirmedSec = u.previousSegmentConfirmedSec;
        runtime.segmentStartedAtMs = u.previousSegmentStartedAtMs;
        runtime.pausedSec = u.previousPausedSec;
        runtime.pauseCount = u.previousPauseCount;
      } else if (u.previousPhase === 'PAUSED' && runtime.state === 'IDLE') {
        runtime.state = 'PAUSED';
        runtime.surface = u.previousSurface;
        runtime.confirmedSec = u.previousConfirmedSec;
        runtime.segmentConfirmedSec = u.previousSegmentConfirmedSec;
        runtime.segmentStartedAtMs = u.previousSegmentStartedAtMs;
        runtime.pausedSec = u.previousPausedSec;
        runtime.pauseCount = u.previousPauseCount;
        runtime.targetSec = u.previousTargetSec;
        runtime.startedAtMs = u.previousStartedAtMs;
      }
      lastEpoch = Date.now();
      return { undone: true, state: snapshot() };
    },

    resetActiveRound: async (): Promise<{ result: ResetRoundOutcome; state: BootstrapState }> => {
      lastUndo = null;
      persistTaskPause();
      const segElapsed = Math.max(0, runtime.confirmedSec - runtime.segmentConfirmedSec);
      let preservedMin = 0;
      if (segElapsed >= 300) {
        recordSession('focus', 'early_done', Math.floor(segElapsed), 0);
        preservedMin = Math.max(1, Math.round(segElapsed / 60));
      }
      runtime.state = 'IDLE';
      runtime.surface = 'standard';
      runtime.capsuleVisible = true;
      runtime.confirmedSec = 0;
      runtime.segmentConfirmedSec = 0;
      runtime.pausedSec = 0;
      runtime.pauseCount = 0;
      runtime.startedAtMs = null;
      runtime.segmentStartedAtMs = null;
      runtime.targetSec = settings.focusMin * 60;
      syncTaskPause();
      return { result: { preservedMin }, state: snapshot() };
    },

    extendBreak: async (deltaMin: number) => {
      const maxSec = 60 * 60;
      runtime.targetSec = Math.min(maxSec, runtime.targetSec + deltaMin * 60);
      return { targetSec: runtime.targetSec, state: snapshot() };
    },

    skipBreak: async () => {
      if (!['SHORT_BREAK', 'LONG_BREAK', 'BREAK_DONE'].includes(runtime.state)) {
        throw new Error('当前不在休息中');
      }
      const isLong = runtime.state === 'LONG_BREAK' || runtime.lastBreakKind === 'long';
      if (runtime.state === 'SHORT_BREAK' || runtime.state === 'LONG_BREAK') {
        recordSession(isLong ? 'long_break' : 'short_break', 'skipped', runtime.confirmedSec, 0);
      }
      if (isLong) runtime.cycleIndex = 0;
      runtime.state = 'FOCUSING';
      runtime.phaseToken += 1;
      runtime.confirmedSec = 0;
      runtime.segmentConfirmedSec = 0;
      runtime.pausedSec = 0;
      runtime.pauseCount = 0;
      runtime.targetSec = settings.focusMin * 60;
      runtime.startedAtMs = Date.now();
      runtime.segmentStartedAtMs = runtime.startedAtMs;
      runtime.surface =
        runtime.preBreakSurface === 'standard'
          ? settings.autoCapsule
            ? 'capsule'
            : 'standard'
          : 'capsule';
      runtime.capsuleVisible = runtime.preBreakSurface !== 'hidden';
      syncTaskPause();
      lastEpoch = Date.now();
      return snapshot();
    },

    startNextFromBreakDone: async () => {
      if (!['SHORT_BREAK', 'LONG_BREAK', 'BREAK_DONE'].includes(runtime.state)) {
        throw new Error('当前不在休息中');
      }
      if (runtime.lastBreakKind === 'long') runtime.cycleIndex = 0;
      runtime.state = 'FOCUSING';
      runtime.surface = settings.autoCapsule ? 'capsule' : 'standard';
      runtime.phaseToken += 1;
      runtime.targetSec = settings.focusMin * 60;
      runtime.confirmedSec = 0;
      runtime.segmentConfirmedSec = 0;
      runtime.pausedSec = 0;
      runtime.pauseCount = 0;
      runtime.startedAtMs = Date.now();
      runtime.segmentStartedAtMs = runtime.startedAtMs;
      syncTaskPause();
      return snapshot();
    },

    createTask: async (name: string, note: string, subs: string[]) => {
      const id = ++nextId;
      const nowMs = Date.now();
      tasks.unshift({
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
        subs: subs.map((text, idx) => ({ id: ++nextId, taskId: id, text, done: false, sortOrder: idx }))
      });
      if (!runtime.currentTaskId) {
        runtime.currentTaskId = id;
        syncTaskPause();
      }
      return snapshot();
    },

    updateTask: async (id: number, name: string, note: string, subs: string[]) => {
      const t = tasks.find((x) => x.id === id);
      if (t) {
        const steps = subs.map(text => text.trim()).filter(Boolean);
        if (t.name === name.trim() && t.note === note.trim() &&
            t.subs.length === steps.length && t.subs.every((sub, i) => sub.text === steps[i])) {
          return snapshot();
        }
        const old = new Map<string, boolean[]>();
        for (const sub of [...t.subs].reverse()) {
          if (!old.has(sub.text)) old.set(sub.text, []);
          old.get(sub.text)!.push(sub.done);
        }
        t.name = name.trim();
        t.note = note.trim();
        t.updatedAt = Date.now();
        t.subs = steps.map((text, idx) => ({
          id: ++nextId,
          taskId: id,
          text,
          done: old.get(text)?.pop() ?? false,
          sortOrder: idx
        }));
      }
      return snapshot();
    },

    toggleTaskDone: async (id: number) => {
      const t = tasks.find((x) => x.id === id);
      if (t) {
        if (runtime.currentTaskId === id) persistTaskPause();
        t.done = !t.done;
        t.completedAt = t.done ? Date.now() : null;
        if (!t.done) t.pausedSec = 0;
        if (t.done && runtime.currentTaskId === id) ensureOpenTask();
        else if (runtime.currentTaskId === id) syncTaskPause();
      }
      return snapshot();
    },

    toggleSubstep: async (taskId: number, subId: number) => {
      const t = tasks.find((x) => x.id === taskId);
      const s = t?.subs.find((x) => x.id === subId);
      if (s) s.done = !s.done;
      return snapshot();
    },

    deleteTask: async (id: number) => {
      if (runtime.currentTaskId === id) {
        persistTaskPause();
        if (runtime.state === 'FOCUSING' || runtime.state === 'PAUSED') {
          const segElapsed = Math.max(0, runtime.confirmedSec - runtime.segmentConfirmedSec);
          if (segElapsed >= 60) {
            const nowMs = Date.now();
            recordSession(
              'focus',
              'early_done',
              Math.floor(segElapsed),
              0,
              'timer',
              id,
              '',
              runtime.segmentStartedAtMs ?? runtime.startedAtMs ?? nowMs - Math.floor(segElapsed) * 1000,
              nowMs
            );
            runtime.segmentConfirmedSec = runtime.confirmedSec;
            runtime.segmentStartedAtMs = nowMs;
            runtime.pausedSec = 0;
            runtime.pauseCount = 0;
          }
        }
      }
      tasks = tasks.filter((t) => t.id !== id);
      sessions.forEach((s) => {
        if (s.taskId === id) s.taskId = null;
      });
      if (runtime.currentTaskId === id) ensureOpenTask();
      return snapshot();
    },

    selectCurrentTask: async (taskId: number | null) => {
      lastUndo = null;
      persistTaskPause();
      if (
        runtime.currentTaskId !== taskId &&
        (runtime.state === 'FOCUSING' || runtime.state === 'PAUSED')
      ) {
        const segElapsed = Math.max(0, runtime.confirmedSec - runtime.segmentConfirmedSec);
        if (segElapsed >= 60) {
          const nowMs = Date.now();
          recordSession(
            'focus',
            'early_done',
            Math.floor(segElapsed),
            0,
            'timer',
            runtime.currentTaskId,
            '',
            runtime.segmentStartedAtMs ?? runtime.startedAtMs ?? nowMs - Math.floor(segElapsed) * 1000,
            nowMs
          );
          runtime.segmentConfirmedSec = runtime.confirmedSec;
          runtime.segmentStartedAtMs = nowMs;
          runtime.pausedSec = 0;
          runtime.pauseCount = 0;
        }
      }
      runtime.currentTaskId = taskId;
      syncTaskPause();
      return snapshot();
    },

    addLaterItem: async (text: string) => {
      laterItems.unshift({ id: ++nextId, text: text.trim(), createdAt: Date.now() });
      return snapshot();
    },

    promoteLaterToTask: async (id: number) => {
      const idx = laterItems.findIndex((l) => l.id === id);
      if (idx >= 0) {
        const [item] = laterItems.splice(idx, 1);
        if (!item) return snapshot();
        const tid = ++nextId;
        tasks.unshift({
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
        if (!runtime.currentTaskId) runtime.currentTaskId = tid;
      }
      return snapshot();
    },

    deleteLaterItem: async (id: number) => {
      laterItems = laterItems.filter((l) => l.id !== id);
      return snapshot();
    },

    createManualSession: async (
      taskId: number | null,
      minutes: number,
      note: string,
      endedAtMs?: number | null
    ) => {
      const cleanNote = note.trim();
      if (cleanNote.length > 200) throw new Error('备注不能超过 200 字');
      const mins = Math.max(5, Math.min(180, Math.round(minutes)));
      const nowMs = Date.now();
      const endMs =
        endedAtMs !== undefined && endedAtMs !== null
          ? Math.min(nowMs, endedAtMs)
          : nowMs;
      if (endMs < 1_577_836_800_000) throw new Error('补录时间无效');
      const startMs = Math.max(0, endMs - mins * 60_000);
      const validTaskId = taskId && tasks.some((t) => t.id === taskId) ? taskId : null;
      lastDeletedSession = null;
      recordSession(
        'focus',
        'completed',
        mins * 60,
        0,
        'manual',
        validTaskId,
        cleanNote,
        startMs,
        endMs,
        mins * 60
      );
      return snapshot();
    },

    updateSessionNote: async (id: number, note: string) => {
      const cleanNote = note.trim();
      if (cleanNote.length > 200) throw new Error('备注不能超过 200 字');
      const s = sessions.find((x) => x.id === id);
      if (s) s.note = cleanNote;
      return snapshot();
    },

    deleteSession: async (id: number) => {
      const idx = sessions.findIndex((x) => x.id === id);
      if (idx >= 0) {
        const [removed] = sessions.splice(idx, 1);
        if (removed) {
          lastDeletedSession = { session: { ...removed }, deletedAtMs: Date.now() };
          if (
            removed.kind === 'focus' &&
            (removed.status === 'completed' || removed.status === 'early_done') &&
            removed.taskId !== null
          ) {
            const t = tasks.find((x) => x.id === removed.taskId);
            if (t) {
              t.donePomo = Math.max(0, t.donePomo - removed.pomoCredit);
              t.actualSec = Math.max(0, t.actualSec - removed.actualSec);
            }
          }
        }
      }
      return snapshot();
    },

    restoreDeletedSession: async () => {
      const backup = lastDeletedSession;
      lastDeletedSession = null;
      if (!backup || Date.now() - backup.deletedAtMs > 15_000) {
        return { restored: false, state: snapshot() };
      }
      const orig = backup.session;
      const boundTask =
        orig.taskId !== null ? tasks.find((t) => t.id === orig.taskId) ?? null : null;
      const restored: FocusSession = {
        ...orig,
        id: ++nextId,
        taskId: boundTask ? boundTask.id : null
      };
      sessions.unshift(restored);
      sessions.sort((a, b) => b.endedAt - a.endedAt || b.id - a.id);
      if (
        boundTask &&
        restored.kind === 'focus' &&
        (restored.status === 'completed' || restored.status === 'early_done')
      ) {
        boundTask.donePomo += restored.pomoCredit;
        boundTask.actualSec += restored.actualSec;
      }
      return { restored: true, state: snapshot() };
    },

    getStatsSummary: async () => computeStats(),

    queryFocusSessions: async (params?: {
      limit?: number;
      offset?: number;
      filter?: SessionFilter;
    }): Promise<SessionPageDto> => {
      const limit = Math.max(1, Math.min(200, params?.limit ?? 40));
      const offset = Math.max(0, params?.offset ?? 0);
      const validOnly = params?.filter === 'valid';
      const allFocus = sessions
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
      Object.assign(settings, patch);
      settings.focusMin = clampFocusMin(settings.focusMin);
      settings.shortBreakMin = Math.max(1, Math.min(15, settings.shortBreakMin));
      settings.longBreakMin = Math.max(10, Math.min(45, settings.longBreakMin));
      settings.cyclesPerLong = Math.max(2, Math.min(8, settings.cyclesPerLong));
      settings.soundVolume = Math.max(0, Math.min(100, settings.soundVolume));
      if (runtime.state === 'IDLE') runtime.targetSec = settings.focusMin * 60;
      runtime.cycleIndex = Math.min(runtime.cycleIndex, settings.cyclesPerLong);
      return {
        result: {
          settings: { ...settings },
          effectiveHotkey: settings.globalHotkey,
          hotkeyFallbackUsed: false
        },
        state: snapshot()
      };
    },

    resetWindowPositions: async () => snapshot(),
    resetCapsuleSize: async () => {
      settings.capsuleWidth = CAPSULE_DEFAULT_WIDTH;
      settings.capsuleHeight = CAPSULE_DEFAULT_HEIGHT;
      settings.capsuleCustomSize = false;
      return snapshot();
    },
    openDataDir: async () => {},

    setSurface: async (surface: WindowSurface) => {
      if (surface === 'standard' && runtime.state === 'BREAK_DONE') {
        if (runtime.lastBreakKind === 'long') runtime.cycleIndex = 0;
        runtime.state = 'IDLE';
        runtime.confirmedSec = 0;
        runtime.segmentConfirmedSec = 0;
        runtime.pausedSec = 0;
        runtime.pauseCount = 0;
        runtime.startedAtMs = null;
        runtime.segmentStartedAtMs = null;
        runtime.targetSec = settings.focusMin * 60;
        syncTaskPause();
      }
      runtime.surface = surface;
      runtime.capsuleVisible = true;
      return snapshot();
    },

    prepareMorphCanvas: async (targetStandardHeight?: number): Promise<MorphCanvas> => {
      const element = document.getElementById('floatWindow')!;
      const r = element.getBoundingClientRect();
      let from = { x: r.x, y: r.y, w: r.width, h: r.height };
      if (element.dataset.surface === 'capsule') capsulePosition = from;
      const capSize = getEffectiveCapsuleSize(settings);
      if (runtime.preBreakSurface === 'hidden' && runtime.surface === 'rest') {
        from = capsulePosition ?? {
          x: Math.min(r.x, innerWidth - capSize.width),
          y: Math.min(r.y, innerHeight - capSize.height),
          w: capSize.width,
          h: capSize.height
        };
      }
      const w = runtime.surface === 'capsule' ? capSize.width : 376;
      const h =
        runtime.surface === 'capsule'
          ? capSize.height
          : runtime.surface === 'rest'
            ? 344
            : Math.max(160, Math.min(560, Math.round(targetStandardHeight ?? 450)));
      const uX = Math.max(0, Math.min(1, from.x / Math.max(1, innerWidth - from.w)));
      const uY = Math.max(0, Math.min(1, from.y / Math.max(1, innerHeight - from.h)));
      const to =
        runtime.surface === 'capsule' &&
        capsulePosition &&
        Math.abs(capsulePosition.w - w) < 2 &&
        Math.abs(capsulePosition.h - h) < 2
          ? capsulePosition
          : { x: uX * Math.max(0, innerWidth - w), y: uY * Math.max(0, innerHeight - h), w, h };
      const canvas = { x: 0, y: 0, w: innerWidth, h: innerHeight };
      return { id: 1, canvas, from, to, work: canvas, dpiScale: 1, surface: runtime.surface };
    },
    presentMorphCanvas: async (_id: number) => {},
    revealMorphFrame: async (_id: number, _entering: boolean) => {},
    commitMorphCanvas: async (_id?: number) => {},

    syncStandardHeight: async () => {},

    hideWindow: async () => {
      runtime.capsuleVisible = false;
      const next = snapshot();
      snapCbs.forEach(cb => cb(next));
    },

    showWindow: async () => {
      runtime.capsuleVisible = true;
      const next = snapshot();
      snapCbs.forEach(cb => cb(next));
    },

    beginWindowDrag: async () => {},
    stepWindowDrag: async () => ({ x: 0, y: 0 }),
    endWindowDrag: async () => {},
    beginCapsuleResize: async (_edge: ResizeEdge): Promise<ResizeCanvas | null> => {
      const el = document.getElementById('floatWindow');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        frameId: 1,
        canvas: { x: 0, y: 0, w: innerWidth, h: innerHeight },
        origin: { x: r.left, y: r.top, w: r.width, h: r.height },
        dpiScale: 1,
        minW: CAPSULE_MIN_WIDTH,
        maxW: CAPSULE_MAX_WIDTH,
        minH: CAPSULE_MIN_HEIGHT,
        maxH: CAPSULE_MAX_HEIGHT
      };
    },
    stepCapsuleResize: async (): Promise<ResizeStep> => {
      const sz = getEffectiveCapsuleSize(settings);
      return {
        width: Math.max(CAPSULE_MIN_WIDTH, Math.min(CAPSULE_MAX_WIDTH, sz.width)),
        height: Math.max(CAPSULE_MIN_HEIGHT, Math.min(CAPSULE_MAX_HEIGHT, sz.height))
      };
    },
    endCapsuleResize: async (finalRect?: VisualRect | null) => {
      if (finalRect) {
        settings.capsuleWidth = Math.round(
          Math.max(CAPSULE_MIN_WIDTH, Math.min(CAPSULE_MAX_WIDTH, finalRect.w))
        );
        settings.capsuleHeight = Math.round(
          Math.max(CAPSULE_MIN_HEIGHT, Math.min(CAPSULE_MAX_HEIGHT, finalRect.h))
        );
        settings.capsuleCustomSize = true;
      }
      return snapshot();
    },
    expandSlipBounds: async (open: boolean) => {
      if (!open) return false;
      const r = document.getElementById('floatWindow')!.getBoundingClientRect();
      return innerHeight - r.bottom < 48 && r.top > innerHeight-r.bottom;
    },
    setPauseWarningCardBounds: async (open: boolean, keepVisible: boolean) => {
      if (open) {
        if (!warningOrigin) {
          warningOrigin = { wasVisible: runtime.capsuleVisible };
        }
        return !warningOrigin.wasVisible;
      }
      if (warningOrigin) {
        const wasVisible = warningOrigin.wasVisible;
        warningOrigin = null;
        if (keepVisible && !wasVisible) {
          runtime.capsuleVisible = true;
        }
      }
      return false;
    },
    showAuxTooltip: async (_text: string, _rect: VisualRect) => {},
    hideAuxTooltip: async () => {},
    showAuxToast: async (_message: string) => {},
    hideAuxToast: async () => {},
    showCapsuleContextMenu: async () => {},
    enterTourStage: async (): Promise<TourStageBounds> => {
      const r = document.getElementById('floatWindow')?.getBoundingClientRect();
      return {
        appX: r ? Math.max(16, r.left) : Math.max(16, (innerWidth - 376) / 2),
        appY: r ? Math.max(16, r.top) : Math.max(16, (innerHeight - 450) / 2),
        stageW: innerWidth,
        stageH: innerHeight
      };
    },
    exitTourStage: async () => {},
    logFrontendError: async () => {},

    onTimerTick: async (cb: TickCb) => {
      tickCbs.add(cb);
      return () => {
        tickCbs.delete(cb);
      };
    },
    onStateSnapshot: async (cb: SnapCb) => {
      snapCbs.add(cb);
      return () => {
        snapCbs.delete(cb);
      };
    },
    onWindowEnvironmentChanged: async (_cb: () => void) => () => {},
    onFocusCompleted: async (cb: FocusCompCb) => {
      focusCompCbs.add(cb);
      return () => {
        focusCompCbs.delete(cb);
      };
    },
    onBreakEnded: async (cb: BreakEndCb) => {
      breakEndCbs.add(cb);
      return () => {
        breakEndCbs.delete(cb);
      };
    },
    onSleepPauseIgnored: async () => () => {},
    onToast: async () => () => {},
    onTrayToggleVisible: async () => () => {},
    onTrayTogglePause: async () => () => {},
    onContextAction: async () => () => {},
    onTourToggleVisible: async () => () => {},
    onTourShowWindow: async () => () => {}
  };
}
