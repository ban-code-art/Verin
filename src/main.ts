import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/surfaces.css';
import './styles/components.css';
import './styles/tour.css';

import { Acoustic, type AcousticConfig } from './audio/acoustic';
import { ipc, isTauriRuntime, type AppIpcClient } from './ipc/client';
import { updates, type UpdateStatus } from './ipc/updates';
import { InteractiveTourController } from './tour/controller';
import {
  applyCapsuleMetrics,
  applyResizeAxisMagnet,
  cursorForResizeEdge,
  detectResizeEdge,
  getEffectiveCapsuleSize
} from './motion/capsuleLayout';
import { CapsuleHoverEngine } from './motion/hoverEngine';
import { VernierDialController } from './motion/vernierDial';
import { SurfaceMorphController, waitForViewport } from './motion/morph';
import { CapsuleTooltipController } from './motion/tooltip';
import { computePauseEscalation, PauseAlertScheduler, type PauseStage } from './pause/escalation';
import type {
  AppSettings,
  BootstrapState,
  CapsuleArchetype,
  ResizeCanvas,
  ResizeEdge,
  SoundProfile,
  TimerTickPayload,
  VisualRect,
  WindowSurface
} from './types/domain';
import {
  CIRCLE_CIRC,
  FOCUS_MIN_LIMIT,
  clamp01,
  prefersReducedMotion,
  clampFocusMin,
  dateToStatDay,
  dayLabel,
  esc,
  fmtClock,
  fmtDur,
  fmtTimeRange,
  pad2,
  toLocalDateInputValue,
  toLocalTimeInputValue
} from './utils/format';
import {
  openTasks,
  renderCapsule,
  renderFinishModalHtml,
  renderHome,
  renderManualLogPage,
  renderRest,
  renderSessionDetailPage,
  renderSettingsPage,
  renderStatsPage,
  renderSwitcherDrawerHtml,
  renderTaskEditPage,
  renderTasksPage,
  type UiViewFlags
} from './views/renderers';

type ViewName =
  | 'home'
  | 'tasks'
  | 'task-edit'
  | 'stats'
  | 'manual-log'
  | 'session-detail'
  | 'settings';

interface RouteEntry {
  view: ViewName;
  params: { id?: number };
}

interface WindowGesture {
  pid: number;
  sx: number;
  sy: number;
  startScreenX: number;
  startScreenY: number;
  latestScreenX: number;
  latestScreenY: number;
  lastX: number;
  lastY: number;
  edge: ResizeEdge | null;
  moved: boolean;
  pending: Promise<void> | null;
  dirty: boolean;
  resizeCanvas: ResizeCanvas | null;
  finalRect: VisualRect | null;
  lastArch: CapsuleArchetype | null;
}

const el = {
  win: document.getElementById('floatWindow') as HTMLElement,
  viewport: document.getElementById('pageViewport') as HTMLElement,
  filament: document.getElementById('topFilamentFill') as HTMLElement,
  slip: document.getElementById('capSlip') as HTMLElement,
  slipForm: document.getElementById('slipForm') as HTMLFormElement,
  slipInput: document.getElementById('slipInput') as HTMLInputElement,
  slipCloseBtn: document.getElementById('slipCloseBtn') as HTMLButtonElement,
  drawerBackdrop: document.getElementById('drawerBackdrop') as HTMLElement,
  drawerSheet: document.getElementById('drawerSheet') as HTMLElement,
  modalOverlay: document.getElementById('modalOverlay') as HTMLElement,
  modalCard: document.getElementById('modalCard') as HTMLElement,
  toast: document.getElementById('toastPill') as HTMLElement,
  tourLayer: document.getElementById('tourLayer') as HTMLElement
};

let state: BootstrapState | null = null;
let savedPreTourNavStack: RouteEntry[] | null = null;
const navStack: RouteEntry[] = [{ view: 'home', params: {} }];
let navAnim: 'none' | 'push' | 'pop' | 'surface' = 'none';
let lastRenderedKey = '';
let modalReturnToCapsule = false;
let finishBusy = false;
let modalMotion: 'enter' | 'exit' | null = null;
let finishToast = '';
let drawerOpen = false;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let rafHandle: number | null = null;
let lastPerf = performance.now();
let gesture: WindowGesture | null = null;
let endingGesture = false;
let standardHeight = 0;
let lastGestureEndPerf = 0;
let slipGeneration = 0;
let strikeBusy = false;
let transitionBusy = false;

const PAUSE_WARNING_DURATION_MS = 12_000;
const pauseScheduler = new PauseAlertScheduler();
let pauseWarningHover = false;
let pauseWarningRemainMs = 0;
let pauseWarningInterval: ReturnType<typeof setInterval> | null = null;
let pauseWarningRevealedHidden = false;
let lastRenderedPauseStage: PauseStage | 0 = 0;
let lastRenderedMarqueeText = '';

const uiFlags: UiViewFlags = {
  statsSubTab: 'stats',
  statsFilter: 'all',
  statsTrendMetric: 'pomos',
  statsSelectedDay: null,
  statsPage: null,
  statsLoadingMore: false,
  sessionDeleteArmedId: null,
  showDoneTasks: false,
  showLaterTasks: false,
  slipOpen: false,
  homeInlineWrite: false,
  homeTaskEnterAnim: false,
  lowRemainingHint: false,
  capTimeRoll: 'none',
  pauseWarningOpen: false
};

const STATS_PAGE_SIZE = 40;
let statsQueryGen = 0;
let sessionDeleteArmTimer: ReturnType<typeof setTimeout> | null = null;
let lastFrontendStatDay = dateToStatDay(new Date());

const currentRoute = (): RouteEntry =>
  navStack[navStack.length - 1] ?? { view: 'home', params: {} };

function audioCfg(): AcousticConfig {
  const s = state?.settings;
  return {
    enabled: s?.soundEnabled ?? true,
    volume: s?.soundVolume ?? 72,
    profile: s?.soundProfile ?? 'bell'
  };
}

function clearToast(): void {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  el.toast.classList.remove('visible', 'has-action', 'is-auxiliary');
  if (!tour.isActive()) void ipc.hideAuxToast().catch(() => {});
}

function showToast(msg: string): void {
  if (!msg) return;
  if (!state?.runtime.capsuleVisible || morph.active) return;
  const auxiliary = el.win.dataset.surface === 'capsule';
  const useNativeAux = auxiliary && isTauriRuntime() && !tour.isActive();
  el.toast.classList.remove('has-action');
  el.toast.textContent = msg;
  el.toast.classList.toggle('visible', !useNativeAux);
  el.toast.classList.toggle('is-auxiliary', auxiliary && !useNativeAux);
  if (useNativeAux) void ipc.showAuxToast(msg).catch(() => {});
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.remove('visible');
    if (!tour.isActive()) void ipc.hideAuxToast().catch(() => {});
  }, 2300);
}

function showUndoToast(msg: string, action = 'undo-quick-complete'): void {
  if (!msg || !state?.runtime.capsuleVisible || morph.active) return;
  if (toastTimer) clearTimeout(toastTimer);
  el.toast.classList.remove('is-auxiliary');
  el.toast.classList.add('has-action', 'visible');
  el.toast.innerHTML = `<span class="toast-text">${esc(msg)}</span><button type="button" class="toast-undo-btn" data-act="${action}">撤销</button>`;
  toastTimer = setTimeout(() => {
    el.toast.classList.remove('visible', 'has-action');
  }, 4000);
}

function disarmSessionDelete(): void {
  if (sessionDeleteArmTimer) {
    clearTimeout(sessionDeleteArmTimer);
    sessionDeleteArmTimer = null;
  }
  uiFlags.sessionDeleteArmedId = null;
}

async function refreshStatsData(preserveCount = false): Promise<void> {
  const client = activeIpc();
  const gen = ++statsQueryGen;
  const filter = uiFlags.statsFilter;
  const limit = preserveCount
    ? Math.max(STATS_PAGE_SIZE, uiFlags.statsPage?.items.length ?? STATS_PAGE_SIZE)
    : STATS_PAGE_SIZE;
  try {
    const [freshStats, page] = await Promise.all([
      client.getStatsSummary(),
      client.queryFocusSessions({ limit: Math.min(200, limit), offset: 0, filter })
    ]);
    if (gen !== statsQueryGen || client !== activeIpc()) return;
    // Both IPC implementations cap each query at 200. Keep deep record pages reachable.
    while (page.hasMore && page.items.length < limit) {
      const offset = page.items.length;
      const next = await client.queryFocusSessions({
        limit: Math.min(200, limit - offset), offset, filter
      });
      if (gen !== statsQueryGen || client !== activeIpc()) return;
      if (!next.items.length) break;
      page.items.push(...next.items);
      page.total = next.total;
      page.hasMore = next.hasMore;
      Object.assign(page.dayTotals, next.dayTotals);
    }
    if (state) state.stats = freshStats;
    uiFlags.statsPage = page;
    lastFrontendStatDay = dateToStatDay(new Date());
    if (currentRoute().view === 'stats' || currentRoute().view === 'session-detail') {
      render();
    }
  } catch {
    // keep existing snapshot cleanly on transient error
  }
}

async function refreshIfDayRolledOver(): Promise<void> {
  const today = dateToStatDay(new Date());
  if (today === lastFrontendStatDay || !state || tour.isActive()) return;
  try {
    const freshStats = await activeIpc().getStatsSummary();
    if (!state || tour.isActive()) return;
    state.stats = freshStats;
    lastFrontendStatDay = today;
    if (currentRoute().view === 'stats' || currentRoute().view === 'session-detail') {
      await refreshStatsData(true);
    } else if (!morph.active) {
      render();
    }
  } catch {
    // ignore transient failure
  }
}

function getCurrentTaskName(snap: BootstrapState | null): string | null {
  if (!snap || snap.runtime.currentTaskId === null) return null;
  return snap.tasks.find((t) => t.id === snap.runtime.currentTaskId)?.name ?? null;
}

function canOpenPauseWarningCard(): boolean {
  if (!state) return false;
  if (state.runtime.state !== 'PAUSED' || state.runtime.surface !== 'capsule') return false;
  if (!state.settings.pauseWarningCardEnabled) return false;
  if (tour.isActive() || currentRoute().view !== 'home') return false;
  if (uiFlags.pauseWarningOpen || uiFlags.slipOpen || gesture || morph.active || drawerOpen) return false;
  if (!el.modalOverlay.hidden) return false;
  return true;
}

async function openPauseWarningCard(
  escState: ReturnType<typeof computePauseEscalation>
): Promise<void> {
  if (!state || !canOpenPauseWarningCard()) return;
  uiFlags.pauseWarningOpen = true;
  pauseWarningHover = false;
  pauseWarningRemainMs = PAUSE_WARNING_DURATION_MS;
  pauseScheduler.markAlerted(escState.stage, state.runtime.taskPausedSec);

  tooltip.hide();
  hoverEngine.forceYield();
  clearResizeCursor();

  try {
    pauseWarningRevealedHidden = await activeIpc().setPauseWarningCardBounds(true, false);
  } catch {
    pauseWarningRevealedHidden = false;
  }

  Acoustic.playPauseKnock(audioCfg());
  render(true);

  if (pauseWarningInterval) clearInterval(pauseWarningInterval);
  const stepMs = 80;
  pauseWarningInterval = setInterval(() => {
    if (!uiFlags.pauseWarningOpen) {
      if (pauseWarningInterval) clearInterval(pauseWarningInterval);
      pauseWarningInterval = null;
      return;
    }
    if (pauseWarningHover) return;
    pauseWarningRemainMs = Math.max(0, pauseWarningRemainMs - stepMs);
    const bar = el.viewport.querySelector<HTMLElement>('[data-pwc-auto-fill]');
    if (bar) {
      bar.style.width = `${((pauseWarningRemainMs / PAUSE_WARNING_DURATION_MS) * 100).toFixed(2)}%`;
    }
    if (pauseWarningRemainMs <= 0) {
      void closePauseWarningCard(false);
    }
  }, stepMs);
}

async function closePauseWarningCard(keepVisible: boolean): Promise<void> {
  if (pauseWarningInterval) {
    clearInterval(pauseWarningInterval);
    pauseWarningInterval = null;
  }
  pauseWarningHover = false;
  if (!uiFlags.pauseWarningOpen) return;
  uiFlags.pauseWarningOpen = false;
  const wasRevealed = pauseWarningRevealedHidden;
  pauseWarningRevealedHidden = false;
  try {
    await activeIpc().setPauseWarningCardBounds(false, keepVisible);
  } catch {
    // ignore native bounds error on shutdown
  }
  if (keepVisible && wasRevealed && state) {
    state.runtime.capsuleVisible = true;
  }
  render(true);
}

const activeIpc = (): AppIpcClient => tour.getSandboxIpc() ?? ipc;

const tour = new InteractiveTourController({
  realIpc: ipc,
  winEl: el.win,
  layerEl: el.tourLayer,
  getRealState: () => state,
  getAudioCfg: () => audioCfg(),
  applySandboxState: (next, allowMorph) => {
    applySnapshot(next, allowMorph);
  },
  applySandboxTick: (tp) => {
    if (!state || tp.phaseToken !== state.runtime.phaseToken) return;
    state.runtime.confirmedSec = tp.confirmedSec;
    state.runtime.pausedSec = tp.pausedSec;
    state.runtime.taskPausedSec = tp.taskPausedSec;
    state.runtime.targetSec = tp.targetSec;
    updateLiveClock();
  },
  resetToHomeRoute: () => {
    navStack.splice(0, navStack.length, { view: 'home', params: {} });
    navAnim = 'none';
  },
  closeTransientOverlays: () => {
    tooltip.hide();
    hoverEngine.forceYield();
    void closePauseWarningCard(false);
    closeSlip();
    closeDrawer();
    resetFinishOverlay(true);
    endPointerInteraction();
  },
  isDrawerOpen: () => drawerOpen,
  isSlipOpen: () => uiFlags.slipOpen,
  onRestoreRealState: async (original) => {
    await morph.cancel();
    const fresh = await ipc.getBootstrapState().catch(() => original);
    if (savedPreTourNavStack && savedPreTourNavStack.length > 0) {
      navStack.splice(0, navStack.length, ...savedPreTourNavStack);
    } else {
      navStack.splice(0, navStack.length, { view: 'home', params: {} });
    }
    savedPreTourNavStack = null;
    navAnim = 'none';
    uiFlags.statsPage = null;
    disarmSessionDelete();
    state = fresh;
    lastRenderedKey = '';
    render(true);
    if (currentRoute().view === 'stats' || currentRoute().view === 'session-detail') {
      void refreshStatsData(false);
    }
  },
  showToast
});

/* ---------- Demand-Driven Animation Loop (0% Idle CPU) ---------- */
function needsFrame(): boolean {
  return hoverEngine.isAnimating() || vernierDial.isAnimating();
}

function wakeLoop(): void {
  if (rafHandle !== null || !needsFrame()) return;
  lastPerf = performance.now();
  const loop = () => {
    const now = performance.now();
    const dtMs = Math.min(32, Math.max(0, now - lastPerf));
    lastPerf = now;

    if (hoverEngine.isAnimating()) hoverEngine.step(dtMs);
    if (vernierDial.isAnimating()) vernierDial.step(dtMs);

    if (needsFrame()) {
      rafHandle = requestAnimationFrame(loop);
    } else {
      rafHandle = null;
    }
  };
  rafHandle = requestAnimationFrame(loop);
}

const hoverEngine = new CapsuleHoverEngine(el.win, el.viewport, {
  getSurface: () => state?.runtime.surface ?? 'standard',
  getPhase: () => state?.runtime.state ?? 'IDLE',
  isHomeView: () => currentRoute().view === 'home' && !!state?.runtime.capsuleVisible && !uiFlags.pauseWarningOpen,
  wakeLoop
});

const vernierDial = new VernierDialController(el.viewport, {
  getFocusMin: () => state?.settings.focusMin ?? FOCUS_MIN_LIMIT,
  isIdle: () => state?.runtime.state === 'IDLE',
  isStandardSurface: () =>
    (state?.runtime.surface ?? 'standard') === 'standard' && currentRoute().view === 'home',
  onLiveMinuteChange: (minute) => {
    if (state) {
      state.settings.focusMin = minute;
      if (state.runtime.state === 'IDLE') state.runtime.targetSec = minute * 60;
    }
    if (tour.isActive()) tour.notifyVernierAdjusted();
  },
  onSettledCommit: (minute) => {
    void activeIpc().updateSettings({ focusMin: minute }).then(({ state: next }) => {
      applySnapshot(next, false);
    });
  },
  onDetentTick: (isMajor5, isEdgeStop) => {
    Acoustic.playDetentTick(audioCfg(), isMajor5, isEdgeStop);
  },
  wakeLoop
});

const tooltip = new CapsuleTooltipController({
  native: isTauriRuntime(),
  allowed: () =>
    !tour.isActive() &&
    el.win.dataset.surface === 'capsule' &&
    !uiFlags.pauseWarningOpen &&
    !morph.active &&
    !gesture &&
    !!state?.runtime.capsuleVisible,
  show: (text, rect) => ipc.showAuxTooltip(text, rect),
  hide: () => ipc.hideAuxTooltip()
});

function measureTargetStandardHeight(target: BootstrapState): number {
  const probe = document.createElement('div');
  probe.className = 'float-window';
  probe.dataset.surface = 'standard';
  probe.dataset.phase = target.runtime.state;
  probe.style.cssText =
    'position:fixed;left:-9999px;top:0;width:376px;visibility:hidden;pointer-events:none;transition:none;';
  probe.innerHTML = `<div class="page-viewport"><div class="page-screen">${renderHome(target, uiFlags)}</div></div>`;
  document.body.appendChild(probe);
  // Only native window bounds need rounding up. The tour stays in CSS pixels.
  const height = probe.getBoundingClientRect().height;
  const measured = tour.isActive() ? height : Math.ceil(height);
  probe.remove();
  return Math.max(160, Math.min(560, measured || 450));
}

const morph = new SurfaceMorphController(el.win, el.viewport, {
  inTour: () => tour.isActive(),
  native: () => isTauriRuntime() && !tour.isActive(),
  prepare: (targetStandardHeight) => activeIpc().prepareMorphCanvas(targetStandardHeight),
  present: (id) => activeIpc().presentMorphCanvas(id),
  reveal: (id, entering) => activeIpc().revealMorphFrame(id, entering),
  commit: (id) => activeIpc().commitMorphCanvas(id),
  measureTargetStandardHeight,
  renderTarget: (target) => {
    const latest = state;
    state = target;
    render(true);
    state = latest;
  },
  prepareGuide: () => tour.beginMorph(),
  progress: (t, position) => {
    if (tour.isActive()) tour.drawMorph(position);
    if (!modalMotion) return;
    const k = modalMotion === 'enter' ? clamp01((t - 0.55) / 0.42) : clamp01(1 - t / 0.36);
    const alpha = k * k * (3 - 2 * k);
    el.modalOverlay.hidden = alpha === 0;
    el.modalOverlay.style.opacity = String(alpha);
    el.modalCard.style.transform = `translateY(${8 * (1 - alpha)}px)`;
  },
  settled: (rendered) => {
    if (modalMotion) resetFinishOverlay(modalMotion === 'exit');
    // The target is already mounted. Rebuilding it restarts CSS animations,
    // resets hover and moves the dial. Only replace it for a newer snapshot.
    if (state && state === rendered) {
      syncCapsuleVisibility(state, el.win.classList.contains('is-pause-warning'));
      updateLiveClock();
      if (state.runtime.surface === 'capsule') hoverEngine.syncAfterRender();
    } else if (state) applySnapshot(state, true);
    if (tour.isActive() && !morph.active) tour.onMorphSettled();
    if (!morph.active && finishToast) {
      showToast(finishToast);
      finishToast = '';
    }
  },
  error: (error) => {
    void ipc.logFrontendError('surface-morph', String(error));
  }
});

/* ---------- State Sync & Render ---------- */
function applySnapshot(next: BootstrapState, allowSurfaceReveal = true): void {
  const prevSurface = el.win.dataset.surface as WindowSurface | undefined;
  const fromHidden = state?.runtime.capsuleVisible === false;
  state = next;
  if (!next.runtime.capsuleVisible) {
    if (uiFlags.slipOpen) closeSlip();
    if (uiFlags.pauseWarningOpen) void closePauseWarningCard(false);
  } else if (next.runtime.state !== 'PAUSED' || next.runtime.surface !== 'capsule') {
    if (uiFlags.pauseWarningOpen) void closePauseWarningCard(true);
  }
  if (next.runtime.state !== 'FOCUSING') {
    uiFlags.lowRemainingHint = false;
  }
  if (morph.active) return;

  const surfaceChanged = Boolean(prevSurface && prevSurface !== next.runtime.surface);
  // The timer can expire while the user is deciding.
  if (surfaceChanged && !el.modalOverlay.hidden && next.runtime.surface === 'rest') {
    stageFinishExit();
  }
  const shouldMorph =
    surfaceChanged &&
    (next.runtime.surface === 'rest' ||
      prevSurface === 'rest' ||
      (allowSurfaceReveal && currentRoute().view === 'home'));

  if (shouldMorph && prevSurface) {
    tooltip.hide();
    hoverEngine.forceYield();
    closeSlip();
    closeDrawer();
    clearResizeCursor();
    navStack.splice(0, navStack.length, { view: 'home', params: {} });
    navAnim = 'none';
    el.toast.classList.remove('visible');
    void ipc.hideAuxToast();
    endPointerInteraction();
    void morph.start(prevSurface, next, fromHidden);
    return;
  }

  if (surfaceChanged) {
    // Direct subpage push: flush native bounds cleanly.
    if (!tour.isActive()) void ipc.commitMorphCanvas();
  }
  render();
}

function setClockText(node: HTMLElement | null, value: string): void {
  if (node && node.textContent !== value) node.textContent = value;
}

function updateLiveClock(): void {
  if (!state || morph.active) return;
  const { runtime, settings } = state;
  const isPaused = runtime.state === 'PAUSED';
  const isBusy =
    runtime.state === 'FOCUSING' ||
    isPaused ||
    runtime.state === 'OVERLEARNING' ||
    runtime.state === 'SHORT_BREAK' ||
    runtime.state === 'LONG_BREAK';
  const rem = isBusy
    ? Math.max(0, runtime.targetSec - runtime.confirmedSec)
    : settings.focusMin * 60;
  const pct = isBusy ? clamp01(runtime.confirmedSec / Math.max(1, runtime.targetSec)) : 0;

  let pauseEsc: ReturnType<typeof computePauseEscalation> | null = null;
  if (isPaused) {
    pauseEsc = computePauseEscalation(
      runtime.taskPausedSec,
      runtime.targetSec,
      runtime.confirmedSec,
      getCurrentTaskName(state)
    );
    if (el.win.dataset.pauseStage !== String(pauseEsc.stage)) el.win.dataset.pauseStage = String(pauseEsc.stage);
    // ONLY during PAUSED: top progress filament grows forward left-to-right!
    el.filament.style.transform = `scaleX(${pauseEsc.progress01.toFixed(4)})`;
  } else {
    delete el.win.dataset.pauseStage;
    lastRenderedPauseStage = 0;
    lastRenderedMarqueeText = '';
    // Focus / Overlearning / Break: keeps original right-to-left countdown shrinking!
    el.filament.style.transform = `scaleX(${1 - pct})`;
  }

  const clockEl = el.viewport.querySelector<HTMLElement>('[data-live-clock]');
  if (clockEl) {
    if (!isBusy && clockEl.querySelector('.hc-min')) {
      const mEl = clockEl.querySelector<HTMLElement>('.hc-min');
      setClockText(mEl, pad2(settings.focusMin));
    } else if (clockEl.classList.contains('hero-clock')) {
      const str = runtime.state === 'BREAK_DONE' ? '00:00' : fmtClock(rem);
      const [mm = '00', ss = '00'] = str.split(':');
      const mEl = clockEl.querySelector<HTMLElement>('.hc-min');
      const sEl = clockEl.querySelector<HTMLElement>('.hc-sec');
      if (mEl && sEl) {
        setClockText(mEl, mm);
        setClockText(sEl, ss);
      } else {
        setClockText(clockEl, str);
      }
    } else if (isPaused && clockEl.classList.contains('cap-time')) {
      // Capsule paused mode shows task-level cumulative paused time counting upward!
      setClockText(clockEl, fmtClock(runtime.taskPausedSec));
    } else {
      setClockText(clockEl, runtime.state === 'BREAK_DONE' ? '00:00' : fmtClock(rem));
    }
  }

  const fill = el.viewport.querySelector<HTMLElement>('[data-vernier-fill]');
  if (fill) fill.style.width = `${pct * 100}%`;
  const needle = el.viewport.querySelector<HTMLElement>('[data-vernier-needle]');
  if (needle) needle.style.left = `${pct * 100}%`;

  const ringProg = el.viewport.querySelector<SVGCircleElement>('.rest-circle-progress');
  if (ringProg && (runtime.state === 'SHORT_BREAK' || runtime.state === 'LONG_BREAK')) {
    ringProg.style.strokeDasharray = `${CIRCLE_CIRC.toFixed(1)}`;
    ringProg.style.strokeDashoffset = `${(CIRCLE_CIRC * pct).toFixed(1)}`;
  }

  const pn = el.viewport.querySelector<HTMLElement>('[data-live-pause]');
  if (pn && isPaused) {
    setClockText(pn, `· ${fmtClock(runtime.taskPausedSec)}`);
  }

  if (isPaused && pauseEsc) {
    const pwcClock = el.viewport.querySelector<HTMLElement>('[data-live-pause-card-clock]');
    setClockText(pwcClock, fmtClock(runtime.taskPausedSec));
    const pwcTitle = el.viewport.querySelector<HTMLElement>('[data-pwc-title]');
    if (pwcTitle && pwcTitle.textContent !== pauseEsc.cardTitle) {
      pwcTitle.textContent = pauseEsc.cardTitle;
    }
    const pwcSub = el.viewport.querySelector<HTMLElement>('[data-pwc-sub]');
    if (pwcSub && pwcSub.textContent !== pauseEsc.cardSub) {
      pwcSub.textContent = pauseEsc.cardSub;
    }

    // Smoothly transition capsule from static title (Stage 1) to horizontal marquee (Stage 2+)
    if (
      runtime.surface === 'capsule' &&
      currentRoute().view === 'home' &&
      !uiFlags.pauseWarningOpen
    ) {
      const wasMarquee = lastRenderedPauseStage >= 2;
      const nowMarquee = pauseEsc.stage >= 2;
      if (wasMarquee !== nowMarquee) {
        lastRenderedPauseStage = pauseEsc.stage;
        lastRenderedMarqueeText = pauseEsc.marqueeCopy;
        render();
        return;
      }
      if (nowMarquee && pauseEsc.marqueeCopy !== lastRenderedMarqueeText) {
        lastRenderedMarqueeText = pauseEsc.marqueeCopy;
        el.viewport.querySelectorAll<HTMLElement>('.cap-marquee-item').forEach((item) => {
          item.textContent = pauseEsc!.marqueeCopy;
        });
      }
      lastRenderedPauseStage = pauseEsc.stage;
    }

    if (canOpenPauseWarningCard() && pauseScheduler.shouldTrigger(pauseEsc.stage, runtime.taskPausedSec)) {
      void openPauseWarningCard(pauseEsc);
    }
  }
}

function syncCapsuleVisibility(state: BootstrapState, isWarningCard: boolean): void {
  el.win.classList.toggle(
    'is-hidden-capsule',
    !isTauriRuntime() &&
      !tour.isActive() &&
      !state.runtime.capsuleVisible &&
      !(isWarningCard && pauseWarningRevealedHidden)
  );
}

let updateStatus: UpdateStatus = { phase: 'ready' };

function render(force = false): void {
  if (!state || vernierDial.isDragging || (morph.active && !force)) return;
  tooltip.hide();

  document.body.dataset.theme = state.settings.theme;
  const route = currentRoute();
  const effectiveSurface: WindowSurface =
    route.view === 'home' ? state.runtime.surface : 'standard';
  const routeKey = `${route.view}:${effectiveSurface}:${route.params.id ?? 0}`;

  const existingScroller = el.viewport.querySelector<HTMLElement>('.subpage-body');
  const savedScrollTop = routeKey === lastRenderedKey && existingScroller ? existingScroller.scrollTop : 0;

  const isWarningCard =
    effectiveSurface === 'capsule' &&
    route.view === 'home' &&
    state.runtime.state === 'PAUSED' &&
    uiFlags.pauseWarningOpen;

  el.win.dataset.surface = effectiveSurface;
  el.win.classList.toggle('is-pause-warning', isWarningCard);
  syncCapsuleVisibility(state, isWarningCard);
  el.win.dataset.phase = state.runtime.state;
  el.win.dataset.showTime =
    state.settings.capsuleShowTime || state.runtime.state === 'PAUSED' ? '1' : '0';
  el.win.dataset.showProgress = state.settings.capsuleShowProgress ? '1' : '0';
  if (state.runtime.state === 'PAUSED') {
    const escSt = computePauseEscalation(
      state.runtime.taskPausedSec,
      state.runtime.targetSec,
      state.runtime.confirmedSec,
      getCurrentTaskName(state)
    );
    el.win.dataset.pauseStage = String(escSt.stage);
    lastRenderedPauseStage = escSt.stage;
    lastRenderedMarqueeText = escSt.marqueeCopy;
  } else {
    delete el.win.dataset.pauseStage;
    lastRenderedPauseStage = 0;
    lastRenderedMarqueeText = '';
  }
  const capSize = getEffectiveCapsuleSize(state.settings);
  applyCapsuleMetrics(
    el.win,
    capSize.width,
    capSize.height,
    state.settings.capsuleShowTime || state.runtime.state === 'PAUSED'
  );
  el.win.classList.toggle(
    'is-long',
    effectiveSurface === 'rest' &&
      (state.runtime.state === 'LONG_BREAK' ||
        (state.runtime.state === 'BREAK_DONE' && state.runtime.lastBreakKind === 'long'))
  );

  let html = '';
  if (route.view === 'home') {
    if (effectiveSurface === 'capsule') html = renderCapsule(state, uiFlags);
    else if (effectiveSurface === 'rest') html = renderRest(state);
    else html = renderHome(state, uiFlags);
  } else if (route.view === 'tasks') {
    html = renderTasksPage(state, uiFlags);
  } else if (route.view === 'task-edit') {
    html = renderTaskEditPage(state, route.params.id ?? 0);
  } else if (route.view === 'stats') {
    html = renderStatsPage(state, uiFlags);
  } else if (route.view === 'manual-log') {
    html = renderManualLogPage(state);
  } else if (route.view === 'session-detail') {
    html = renderSessionDetailPage(state, route.params.id ?? 0, uiFlags);
  } else if (route.view === 'settings') {
    html = renderSettingsPage(state, updateStatus);
  }

  // A route owns its scroll area, never the native window bounds.
  if (effectiveSurface === 'standard' && route.view !== 'home') {
    if (!standardHeight) standardHeight = measureTargetStandardHeight(state);
    el.viewport.style.height = standardHeight + 'px';
  } else {
    el.viewport.style.removeProperty('height');
  }

  // A snapshot for the same editor must not reset the form, IME or submit lock.
  if (routeKey === lastRenderedKey && (route.view === 'task-edit' || route.view === 'manual-log')) {
    updateLiveClock();
    return;
  }
  const draft = routeKey === lastRenderedKey && route.view === 'session-detail'
    ? el.viewport.querySelector<HTMLTextAreaElement>('#sdNote')
    : null;
  const restoreFocus = draft && document.activeElement === draft;
  const animClass =
    routeKey !== lastRenderedKey &&
    (navAnim === 'push' || navAnim === 'pop' || navAnim === 'surface')
      ? `anim-${navAnim}`
      : '';
  el.viewport.innerHTML = `<div class="page-screen ${animClass}">${html}</div>`;
  navAnim = 'none';
  uiFlags.capTimeRoll = 'none';
  uiFlags.homeTaskEnterAnim = false;
  lastRenderedKey = routeKey;

  if (savedScrollTop > 0) {
    const nextScroller = el.viewport.querySelector<HTMLElement>('.subpage-body');
    if (nextScroller) nextScroller.scrollTop = savedScrollTop;
  }

  if (draft && draft.value !== draft.defaultValue) {
    const note = el.viewport.querySelector<HTMLTextAreaElement>('#sdNote');
    const count = el.viewport.querySelector('#sdNoteCount');
    if (note && count) {
      note.value = draft.value;
      count.textContent = note.value.length + '/200';
      if (restoreFocus) {
        note.focus({ preventScroll: true });
        note.setSelectionRange(draft.selectionStart, draft.selectionEnd, draft.selectionDirection);
      }
    }
  }
  bindForms();
  updateLiveClock();
  if ((!morph.active || effectiveSurface === 'capsule') && !isWarningCard) {
    hoverEngine.syncAfterRender(morph.active);
  }

  if (effectiveSurface === 'standard' && route.view === 'home' && !uiFlags.slipOpen && !tour.isActive()) {
    const h = el.viewport.getBoundingClientRect().height;
    if (h >= 160 && h !== standardHeight) {
      standardHeight = h;
      if (!morph.active && !tour.isActive()) void ipc.syncStandardHeight(Math.ceil(h));
    }
  }
  if (tour.isActive() && !morph.active) tour.onUiUpdated();
}

/* ---------- Navigation & Overlays ---------- */
async function flushPendingDialMinute(): Promise<void> {
  const pendingMin = vernierDial.flushPendingSnap();
  if (pendingMin !== null) {
    const { state: next } = await activeIpc().updateSettings({ focusMin: pendingMin });
    if (state) state = next;
  }
}

async function pushView(view: ViewName, params: { id?: number } = {}): Promise<void> {
  await morph.cancel();
  await flushPendingDialMinute();
  await closePauseWarningCard(true);
  disarmSessionDelete();
  uiFlags.homeInlineWrite = false;
  hoverEngine.forceYield();
  closeDrawer();
  closeSlip();
  navStack.push({ view, params });
  navAnim = 'push';
  if (state && state.runtime.surface !== 'standard') {
    const next = await activeIpc().setSurface('standard');
    applySnapshot(next, false);
  } else {
    render();
  }
  if (view === 'stats') {
    void refreshStatsData(false);
  }
}

async function popView(): Promise<void> {
  await morph.cancel();
  disarmSessionDelete();
  closeDrawer();
  closeSlip();
  if (navStack.length <= 1) return;
  navStack.pop();
  navAnim = 'pop';
  if (
    state &&
    currentRoute().view === 'home' &&
    (state.runtime.state === 'SHORT_BREAK' ||
      state.runtime.state === 'LONG_BREAK' ||
      state.runtime.state === 'BREAK_DONE')
  ) {
    const next = await activeIpc().setSurface('rest');
    applySnapshot(next, false);
    return;
  }
  render();
  if (currentRoute().view === 'stats') {
    void refreshStatsData(true);
  }
}

async function switchSurface(surface: WindowSurface): Promise<void> {
  await morph.cancel();
  await flushPendingDialMinute();
  await closePauseWarningCard(true);
  uiFlags.homeInlineWrite = false;
  hoverEngine.forceYield();
  closeDrawer();
  closeSlip();
  navStack.splice(0, navStack.length, { view: 'home', params: {} });
  const next = await activeIpc().setSurface(surface);
  applySnapshot(next, true);
}

function openSwitcherDrawer(): void {
  if (!state) return;
  drawerOpen = true;
  el.drawerSheet.innerHTML = renderSwitcherDrawerHtml(state);
  el.drawerBackdrop.hidden = false;
  document.getElementById('drawerCloseBtn')?.addEventListener('click', closeDrawer);
  document.getElementById('drawerCancelBtn')?.addEventListener('click', closeDrawer);
  if (tour.isActive()) tour.onUiUpdated();
}

function closeDrawer(): void {
  drawerOpen = false;
  el.drawerBackdrop.hidden = true;
  if (tour.isActive()) tour.onUiUpdated();
}

function syncSlipButtonState(): void {
  const plus = el.viewport.querySelector<HTMLElement>('.cap-plus');
  plus?.classList.toggle('is-open', uiFlags.slipOpen);
  const homeSlip = el.viewport.querySelector<HTMLElement>('.hero-actions [data-act="toggle-slip"]');
  homeSlip?.classList.toggle('is-active', uiFlags.slipOpen);
}

async function toggleSlip(): Promise<void> {
  if (uiFlags.slipOpen) { closeSlip(); return; }
  if (morph.active) return;
  tooltip.hide();
  const generation = ++slipGeneration;
  uiFlags.slipOpen = true;
  const capsule = el.win.dataset.surface === 'capsule';
  const openUp = capsule && await activeIpc().expandSlipBounds(true);
  if (generation !== slipGeneration) return;
  el.slip.classList.toggle('open-up', openUp);
  el.win.classList.add(capsule ? 'is-slip-open' : 'is-inline-slip');
  el.win.classList.toggle('is-slip-up', openUp);
  el.slip.hidden = false;
  syncSlipButtonState();
  el.slipInput.value = '';
  el.slipInput.focus({ preventScroll: true });
  if (tour.isActive()) tour.onUiUpdated();
}

function closeSlip(): void {
  ++slipGeneration;
  if (!uiFlags.slipOpen && el.slip.hidden) return;
  uiFlags.slipOpen = false;
  el.slip.hidden = true;
  const inline = el.win.classList.contains('is-inline-slip');
  el.win.classList.remove('is-slip-open', 'is-slip-up', 'is-inline-slip');
  el.slip.classList.remove('open-up');
  syncSlipButtonState();
  if (!inline) void activeIpc().expandSlipBounds(false);
  if (tour.isActive()) tour.onUiUpdated();
}

function resetFinishOverlay(hidden: boolean): void {
  modalMotion = null;
  el.modalOverlay.hidden = hidden;
  el.modalOverlay.inert = false;
  el.modalOverlay.style.opacity = '';
  el.modalCard.style.transform = '';
  el.modalOverlay.classList.remove('is-opening');
  if (hidden) modalReturnToCapsule = false;
}

function stageFinishExit(): void {
  modalMotion = 'exit';
  el.modalOverlay.inert = true;
  el.modalOverlay.classList.remove('is-opening');
}

function showFinishResult(next: BootstrapState, message = ''): void {
  applySnapshot(next);
  if (morph.active) {
    finishToast = message;
    return;
  }
  if (!prefersReducedMotion()) {
    el.viewport.querySelector('.page-screen')?.animate(
      [{ opacity: 0.55 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' }
    );
  }
  showToast(message);
}

async function openFinishModal(
  elapsedMin: number,
  remainingMin: number,
  segmentElapsedMin = elapsedMin,
  hasPriorSegment = false
): Promise<void> {
  if (!state) return;
  hoverEngine.forceYield();
  modalReturnToCapsule = state.runtime.surface === 'capsule';
  const next = modalReturnToCapsule ? await activeIpc().setSurface('standard') : state;
  if (next.runtime.state !== 'FOCUSING' && next.runtime.state !== 'PAUSED') {
    applySnapshot(next);
    return;
  }
  el.modalCard.innerHTML = renderFinishModalHtml(
    elapsedMin,
    remainingMin,
    next.runtime.currentTaskId !== null,
    segmentElapsedMin,
    hasPriorSegment
  );
  if (modalReturnToCapsule) {
    modalMotion = 'enter';
    el.modalOverlay.inert = true;
    applySnapshot(next);
  } else {
    el.modalOverlay.classList.toggle('is-opening', !prefersReducedMotion());
    el.modalOverlay.hidden = false;
  }
}

type FinishChoice = 'cancel' | 'overlearn' | 'early_break' | 'early_idle';

async function resolveFinish(choice: FinishChoice): Promise<void> {
  if (!state || finishBusy || morph.active || el.modalOverlay.hidden) return;
  finishBusy = true;
  try {
    // Keep the sheet visible while the backend resolves the destination.
    let next = choice === 'cancel' ? state : await activeIpc().confirmFinishFocus(choice);
    if (modalReturnToCapsule && (choice === 'cancel' || choice === 'overlearn')) {
      next = await activeIpc().setSurface('capsule');
    }
    if (choice === 'early_break') Acoustic.playCompletion(audioCfg(), false);
    else if (choice === 'overlearn' || choice === 'early_idle') Acoustic.playTap(audioCfg());
    if (next.runtime.surface !== 'standard') {
      stageFinishExit();
      applySnapshot(next);
    } else {
      el.modalOverlay.inert = true;
      if (choice !== 'cancel') showFinishResult(next);
      if (!prefersReducedMotion()) {
        const timing = { duration: 110, easing: 'ease-out' };
        el.modalCard.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(8px)' }], timing);
        await el.modalOverlay.animate([{ opacity: 1 }, { opacity: 0 }], timing).finished;
      }
      if (!modalMotion) resetFinishOverlay(true);
    }
  } catch (error) {
    el.modalOverlay.inert = false;
    void ipc.logFrontendError('finish-choice', String(error));
    showToast('操作失败，请重试');
  } finally {
    finishBusy = false;
  }
}

/* ---------- Forms & Inputs ---------- */
function reportFormFailure(error: unknown): void {
  const detail = error as { code?: string; message?: string } | null;
  if (detail?.code === 'VALIDATION_ERROR' && detail.message) {
    showToast(detail.message.replace(/^validation error: /, ''));
    return;
  }
  showToast('保存失败，请重试');
}

function bindForms(): void {
  vernierDial.mount();

  const slider = document.getElementById('volSlider') as HTMLInputElement | null;
  if (slider) {
    const valEl = document.getElementById('volVal');
    slider.oninput = () => {
      const vol = Number(slider.value);
      if (state) state.settings.soundVolume = vol;
      if (valEl) valEl.textContent = `${vol}%`;
    };
    slider.onchange = async () => {
      const vol = Number(slider.value);
      const { state: next } = await activeIpc().updateSettings({ soundVolume: vol });
      applySnapshot(next, false);
      if (next.settings.soundEnabled) Acoustic.playCompletion(audioCfg(), true);
    };
  }

  const qf = document.getElementById('taskQuickForm') as HTMLFormElement | null;
  if (qf) {
    qf.onsubmit = async (e) => {
      e.preventDefault();
      if (qf.dataset.submitting === '1') return;
      const inp = document.getElementById('taskQuickInput') as HTMLInputElement | null;
      const name = inp?.value.trim() ?? '';
      if (!name) return;
      qf.dataset.submitting = '1';
      try {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().createTask(name, '', []);
        applySnapshot(next, false);
      } catch (error) {
        reportFormFailure(error);
      } finally {
        delete qf.dataset.submitting;
      }
    };
  }

  const tef = document.getElementById('taskEditForm') as HTMLFormElement | null;
  if (tef) {
    tef.onsubmit = async (e) => {
      e.preventDefault();
      if (tef.dataset.submitting === '1') return;
      const id = Number(tef.dataset.id || 0);
      const name = (document.getElementById('teName') as HTMLInputElement)?.value.trim() ?? '';
      if (!name) return;
      const note = (document.getElementById('teNote') as HTMLTextAreaElement)?.value.trim() ?? '';
      const subs = ((document.getElementById('teSubs') as HTMLTextAreaElement)?.value ?? '')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);
      if (subs.some((line) => Array.from(line).length > 200)) {
        showToast('单条子步骤最多 200 字');
        return;
      }
      tef.dataset.submitting = '1';
      try {
        Acoustic.playTap(audioCfg());
        const next = id
          ? await activeIpc().updateTask(id, name, note, subs)
          : await activeIpc().createTask(name, note, subs);
        applySnapshot(next, false);
        await popView();
        showToast(id ? '已保存修改' : '已添加任务');
      } catch (error) {
        reportFormFailure(error);
      } finally {
        delete tef.dataset.submitting;
      }
    };
  }

  const trendCols = el.viewport.querySelectorAll<HTMLElement>('.t-col[data-detail]');
  const detailLine = document.getElementById('trendDetailLine');
  if (trendCols.length && detailLine) {
    trendCols.forEach((col) => {
      const preview = () => {
        const d = col.dataset.detail;
        if (d) detailLine.textContent = d;
      };
      col.onmouseenter = preview;
      col.onfocus = preview;
    });
  }

  const mlf = document.getElementById('manualLogForm') as HTMLFormElement | null;
  if (mlf) {
    const minInp = document.getElementById('mlMin') as HTMLInputElement | null;
    const dateInp = document.getElementById('mlDate') as HTMLInputElement | null;
    const timeInp = document.getElementById('mlTime') as HTMLInputElement | null;
    const noteInp = document.getElementById('mlNote') as HTMLInputElement | null;
    const noteCount = document.getElementById('mlNoteCount');
    const previewEl = document.getElementById('mlRangePreview');
    const dateModeBtns = mlf.querySelectorAll<HTMLButtonElement>('[data-ml-date-mode]');
    const presetBtns = mlf.querySelectorAll<HTMLButtonElement>('[data-ml-preset]');
    let dateMode: 'today' | 'yesterday' | 'custom' = 'today';
    let timeTouched = false;

    const resolveSelectedEndMs = (): { endMs: number | null; clampedFuture: boolean } => {
      if (dateMode === 'today' && !timeTouched) {
        return { endMs: null, clampedFuture: false };
      }
      const now = new Date();
      let dateStr = toLocalDateInputValue(now);
      if (dateMode === 'yesterday') {
        const y = new Date(now.getTime());
        y.setDate(y.getDate() - 1);
        dateStr = toLocalDateInputValue(y);
      } else if (dateMode === 'custom' && dateInp?.value) {
        dateStr = dateInp.value;
      }
      const timeStr = timeInp?.value || toLocalTimeInputValue(now);
      const [yy, mm, dd] = dateStr.split('-').map(Number);
      const [hh, mi] = timeStr.split(':').map(Number);
      if (!yy || !mm || !dd || Number.isNaN(hh) || Number.isNaN(mi)) {
        return { endMs: null, clampedFuture: false };
      }
      const target = new Date(yy, mm - 1, dd, hh, mi, 0, 0).getTime();
      if (target > Date.now()) {
        return { endMs: Date.now(), clampedFuture: true };
      }
      return { endMs: target, clampedFuture: false };
    };

    const syncManualPreview = () => {
      const mins = Math.max(5, Math.min(180, Math.round(Number(minInp?.value) || 25)));
      presetBtns.forEach((b) => {
        b.classList.toggle('is-active', Number(b.dataset.mlPreset) === mins);
      });
      if (noteCount && noteInp) {
        noteCount.textContent = `${noteInp.value.length}/200`;
      }
      if (previewEl) {
        const { endMs, clampedFuture } = resolveSelectedEndMs();
        const effEnd = endMs ?? Date.now();
        const effStart = effEnd - mins * 60_000;
        const statDay = dateToStatDay(new Date(effEnd));
        previewEl.textContent = `将记入：${dayLabel(statDay)} ${fmtTimeRange(effStart, effEnd)} · ${fmtDur(mins * 60)}${clampedFuture ? '（已限制至当前时间）' : ''}`;
      }
    };

    presetBtns.forEach((btn) => {
      btn.onclick = () => {
        const nextVal = btn.dataset.mlPreset ?? '25';
        if (minInp && minInp.value !== nextVal) {
          minInp.value = nextVal;
          Acoustic.playSwitch(audioCfg());
        }
        syncManualPreview();
      };
    });

    dateModeBtns.forEach((btn) => {
      btn.onclick = () => {
        const mode = (btn.dataset.mlDateMode ?? 'today') as 'today' | 'yesterday' | 'custom';
        if (dateMode !== mode) {
          Acoustic.playSwitch(audioCfg());
        }
        dateMode = mode;
        dateModeBtns.forEach((b) => {
          const on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        if (dateInp) {
          dateInp.hidden = mode !== 'custom';
          if (mode === 'yesterday') {
            const y = new Date();
            y.setDate(y.getDate() - 1);
            dateInp.value = toLocalDateInputValue(y);
          } else if (mode === 'today') {
            dateInp.value = toLocalDateInputValue(new Date());
          }
        }
        if (mode === 'yesterday' && !timeTouched && timeInp) {
          timeInp.value = '21:00';
        } else if (mode === 'today' && !timeTouched && timeInp) {
          timeInp.value = toLocalTimeInputValue(new Date());
        }
        syncManualPreview();
      };
    });

    if (minInp) minInp.oninput = syncManualPreview;
    if (dateInp) dateInp.onchange = syncManualPreview;
    if (timeInp) {
      timeInp.oninput = () => {
        timeTouched = true;
        syncManualPreview();
      };
    }
    if (noteInp) noteInp.oninput = syncManualPreview;
    syncManualPreview();

    mlf.onsubmit = async (e) => {
      e.preventDefault();
      if (mlf.dataset.submitting === '1') return;
      mlf.dataset.submitting = '1';
      try {
        const tid = Number((document.getElementById('mlTask') as HTMLSelectElement)?.value || 0);
        const mins = Math.max(
          5,
          Math.min(180, Math.round(Number(minInp?.value) || 25))
        );
        const note = noteInp?.value.trim() ?? '';
        const { endMs } = resolveSelectedEndMs();
        const next = await activeIpc().createManualSession(tid || null, mins, note, endMs);
        uiFlags.statsSubTab = 'records';
        Acoustic.playTap(audioCfg());
        applySnapshot(next, false);
        await popView();
        showToast(`已补录 ${mins} 分钟专注`);
      } catch (error) {
        reportFormFailure(error);
      } finally {
        delete mlf.dataset.submitting;
      }
    };
  }

  const sdf = document.getElementById('sessionDetailForm') as HTMLFormElement | null;
  if (sdf) {
    const noteEl = document.getElementById('sdNote') as HTMLTextAreaElement | null;
    const countEl = document.getElementById('sdNoteCount');
    if (noteEl && countEl) {
      noteEl.oninput = () => {
        countEl.textContent = `${noteEl.value.length}/200`;
      };
    }
    sdf.onsubmit = async (e) => {
      e.preventDefault();
      if (sdf.dataset.submitting === '1') return;
      sdf.dataset.submitting = '1';
      try {
        const id = Number(sdf.dataset.id || 0);
        const note = noteEl?.value.trim() ?? '';
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().updateSessionNote(id, note);
        applySnapshot(next, false);
        await popView();
        showToast('备注已更新');
      } catch (error) {
        reportFormFailure(error);
      } finally {
        delete sdf.dataset.submitting;
      }
    };
  }

  const hif = document.getElementById('homeInlineTaskForm') as HTMLFormElement | null;
  if (hif) {
    const inp = document.getElementById('homeInlineTaskInput') as HTMLInputElement | null;
    hif.onsubmit = async (e) => {
      e.preventDefault();
      if (hif.dataset.submitting === '1') return;
      const name = inp?.value.trim() ?? '';
      if (!name) {
        uiFlags.homeInlineWrite = false;
        render();
        return;
      }
      hif.dataset.submitting = '1';
      try {
        clearToast();
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().createTask(name, '', []);
        uiFlags.homeInlineWrite = false;
        uiFlags.homeTaskEnterAnim = true;
        applySnapshot(next, false);
        showToast('已添加并切换当前任务');
      } catch (error) {
        reportFormFailure(error);
      } finally {
        delete hif.dataset.submitting;
      }
    };
    if (inp) {
      inp.onkeydown = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          uiFlags.homeInlineWrite = false;
          render();
        }
      };
      inp.onblur = () => {
        setTimeout(() => {
          if (!uiFlags.homeInlineWrite) return;
          const active = document.activeElement;
          if (active && hif.contains(active)) return;
          if (!inp.value.trim()) {
            uiFlags.homeInlineWrite = false;
            render();
          }
        }, 120);
      };
    }
  }
}

/* ---------- Action Router ---------- */
async function handleAction(act: string, id: number, btn: HTMLElement | null): Promise<void> {
  if (!state || finishBusy || !el.modalOverlay.hidden) return;
  const ending = ['finish-focus', 'finish-overlearning', 'abort-focus'].includes(act);
  const transitioning = ['start-focus', 'start-next-focus', 'skip-break'].includes(act);
  if (ending && morph.active) return;
  if (transitioning && transitionBusy) return;
  if (ending) finishBusy = true;
  if (transitioning) transitionBusy = true;

  try {
    switch (act) {
      case 'start-tour':
        savedPreTourNavStack = navStack.map((entry) => ({
          view: entry.view,
          params: { ...entry.params }
        }));
        Acoustic.playTap(audioCfg());
        await tour.start();
        break;
      case 'back':
        await popView();
        break;
      case 'goto': {
        const view = (btn?.dataset.view ?? 'home') as ViewName;
        await pushView(view);
        break;
      }
      case 'to-standard':
        await switchSurface('standard');
        break;
      case 'to-capsule':
        if (
          state.runtime.state === 'SHORT_BREAK' ||
          state.runtime.state === 'LONG_BREAK' ||
          state.runtime.state === 'BREAK_DONE'
        ) {
          const next = await activeIpc().skipBreak();
          applySnapshot(next, true);
        } else {
          await switchSurface('capsule');
        }
        break;
      case 'hide-window':
        await morph.cancel();
        await flushPendingDialMinute();
        await closePauseWarningCard(false);
        uiFlags.homeInlineWrite = false;
        tooltip.hide();
        hoverEngine.forceYield();
        closeSlip();
        closeDrawer();
        await activeIpc().hideWindow();
        if (state) state.runtime.capsuleVisible = false;
        render();
        break;
      case 'open-switcher':
        if (
          !tour.isActive() &&
          state.runtime.currentTaskId === null &&
          openTasks(state).length === 0
        ) {
          uiFlags.homeInlineWrite = true;
          render();
          document.getElementById('homeInlineTaskInput')?.focus();
        } else {
          openSwitcherDrawer();
        }
        break;
      case 'quick-complete-task': {
        if (strikeBusy || !state.runtime.currentTaskId || state.runtime.state === 'OVERLEARNING') {
          break;
        }
        strikeBusy = true;
        try {
          clearToast();
          uiFlags.lowRemainingHint = false;
          Acoustic.playTap(audioCfg());
          const row = el.viewport.querySelector<HTMLElement>('[data-home-task-row]');
          if (row && !prefersReducedMotion()) {
            row.classList.add('is-striking');
            await new Promise((r) => setTimeout(r, 230));
            row.classList.add('is-exiting');
            await new Promise((r) => setTimeout(r, 140));
          }
          const { result, state: next } = await activeIpc().completeCurrentTaskQuick();
          uiFlags.homeTaskEnterAnim = true;
          uiFlags.homeInlineWrite = result.nextTaskId === null && !tour.isActive();
          uiFlags.lowRemainingHint = result.lowRemaining;
          if (result.exitedPause) {
            pauseScheduler.reset();
            await closePauseWarningCard(true);
          }
          applySnapshot(next, false);
          if (uiFlags.homeInlineWrite) {
            document.getElementById('homeInlineTaskInput')?.focus();
          }
          if (result.canUndo) {
            const shortName =
              result.completedTaskName.length > 14
                ? `${result.completedTaskName.slice(0, 14)}…`
                : result.completedTaskName;
            showUndoToast(`已完成「${shortName}」`);
          }
        } finally {
          strikeBusy = false;
        }
        break;
      }
      case 'undo-quick-complete': {
        clearToast();
        Acoustic.playTap(audioCfg());
        const { undone, state: next } = await activeIpc().undoQuickComplete();
        if (undone) {
          uiFlags.homeInlineWrite = false;
          uiFlags.homeTaskEnterAnim = true;
          uiFlags.lowRemainingHint = false;
          if (next.runtime.state === 'PAUSED') {
            const escSt = computePauseEscalation(
              next.runtime.taskPausedSec,
              next.runtime.targetSec,
              next.runtime.confirmedSec,
              getCurrentTaskName(next)
            );
            pauseScheduler.syncSilentWatermark(escSt.stage, next.runtime.taskPausedSec);
          }
          applySnapshot(next, false);
          showToast('已撤销划掉');
        }
        break;
      }
      case 'reset-active-round': {
        clearToast();
        uiFlags.lowRemainingHint = false;
        uiFlags.homeInlineWrite = false;
        pauseScheduler.reset();
        await closePauseWarningCard(true);
        Acoustic.playTap(audioCfg());
        const { result, state: next } = await activeIpc().resetActiveRound();
        applySnapshot(next, false);
        showToast(
          result.preservedMin > 0
            ? `已保留 ${result.preservedMin} 分钟记录，可滑刻度重设新轮`
            : '已重置本轮，可滑动刻度重设时长'
        );
        break;
      }
      case 'warning-resume': {
        await closePauseWarningCard(true);
        await handleAction('resume-focus', 0, null);
        break;
      }
      case 'warning-dismiss': {
        Acoustic.playTap(audioCfg());
        await closePauseWarningCard(false);
        break;
      }
      case 'pick-current': {
        closeDrawer();
        clearToast();
        uiFlags.homeInlineWrite = false;
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().selectCurrentTask(id > 0 ? id : null);
        if (next.runtime.state === 'PAUSED') {
          const escSt = computePauseEscalation(
            next.runtime.taskPausedSec,
            next.runtime.targetSec,
            next.runtime.confirmedSec,
            getCurrentTaskName(next)
          );
          pauseScheduler.syncSilentWatermark(escSt.stage, next.runtime.taskPausedSec);
        }
        applySnapshot(next, false);
        break;
      }
      case 'start-focus': {
        clearToast();
        uiFlags.homeInlineWrite = false;
        uiFlags.lowRemainingHint = false;
        pauseScheduler.reset();
        await flushPendingDialMinute();
        closeDrawer();
        closeSlip();
        hoverEngine.forceYield();
        Acoustic.playTap(audioCfg());
        navStack.splice(0, navStack.length, { view: 'home', params: {} });
        const next = await activeIpc().startFocus();
        applySnapshot(next, true);
        break;
      }
      case 'start-next-focus': {
        clearToast();
        pauseScheduler.reset();
        Acoustic.playTap(audioCfg());
        navStack.splice(0, navStack.length, { view: 'home', params: {} });
        const next = await activeIpc().startNextFromBreakDone();
        applySnapshot(next, true);
        break;
      }
      case 'pause-focus': {
        if (state.settings.strictMode) {
          showToast('当前为严格模式，不可暂停（可在「设置 → 专注模式」切回温和）');
          return;
        }
        clearToast();
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().pauseFocus();
        const escSt = computePauseEscalation(
          next.runtime.taskPausedSec,
          next.runtime.targetSec,
          next.runtime.confirmedSec,
          getCurrentTaskName(next)
        );
        // Align watermark so resuming pause on an already-high task won't blast immediately on click.
        pauseScheduler.syncSilentWatermark(escSt.stage, next.runtime.taskPausedSec);
        uiFlags.capTimeRoll = 'to-pause';
        applySnapshot(next, false);
        break;
      }
      case 'resume-focus': {
        clearToast();
        await closePauseWarningCard(true);
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().resumeFocus();
        uiFlags.capTimeRoll = 'to-focus';
        applySnapshot(next, false);
        break;
      }
      case 'finish-focus': {
        Acoustic.playTap(audioCfg());
        const { result, state: next } = await activeIpc().requestFinishFocus();
        if (result.outcome === 'aborted_under_5m') {
          hoverEngine.forceYield();
          closeSlip();
          showFinishResult(next, '未满 5 分钟，本次未计入有效番茄');
        } else {
          state = next;
          await openFinishModal(
            result.elapsedMin,
            result.remainingMin,
            result.segmentElapsedMin,
            result.hasPriorSegment
          );
        }
        break;
      }
      case 'finish-overlearning': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().finishOverlearning();
        showFinishResult(next, '已结束复盘并记录实际专注时长');
        break;
      }
      case 'abort-focus': {
        hoverEngine.forceYield();
        closeSlip();
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().abortFocus();
        showFinishResult(next, '已结束本次计时');
        break;
      }
      case 'adjust-focus': {
        const delta = Number(btn?.dataset.delta ?? 0);
        const curMin = Math.round(state.runtime.targetSec / 60);
        const { targetMin, state: next } = await activeIpc().adjustActiveFocus(delta);
        if (targetMin === curMin) {
          Acoustic.playDetentTick(audioCfg(), false, true);
          showToast(delta > 0 ? '已达单次最长专注 90 分钟' : '不可短于已专注进度');
        } else {
          Acoustic.playDetentTick(audioCfg(), true, false);
          applySnapshot(next, false);
          showToast(`本次专注目标已调至 ${targetMin} 分钟`);
        }
        break;
      }
      case 'snap-focus-min': {
        if (state.runtime.state === 'IDLE') {
          vernierDial.snapTo(clampFocusMin(Number(btn?.dataset.val ?? FOCUS_MIN_LIMIT)), 0);
        }
        break;
      }
      case 'toggle-slip':
        await toggleSlip();
        break;
      case 'extend-break': {
        const delta = Number(btn?.dataset.min ?? 2);
        const prevSec = state.runtime.targetSec;
        const { targetSec, state: next } = await activeIpc().extendBreak(delta);
        if (targetSec === prevSec) {
          Acoustic.playDetentTick(audioCfg(), false, true);
        } else {
          Acoustic.playTap(audioCfg());
        }
        applySnapshot(next, false);
        showToast(targetSec === prevSec ? '已达单次最长休息 60 分钟上限' : `已延长 +${delta} 分钟`);
        break;
      }
      case 'skip-break': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().skipBreak();
        applySnapshot(next, true);
        break;
      }
      case 'toggle-pin': {
        const nextPinned = !state.settings.pinned;
        Acoustic.playSwitch(audioCfg());
        const { state: next } = await activeIpc().updateSettings({ pinned: nextPinned });
        applySnapshot(next, false);
        showToast(nextPinned ? '已始终置顶' : '已贴回桌面');
        break;
      }
      case 'toggle-sub': {
        const subId = Number(btn?.dataset.subId ?? 0);
        if (!subId) break;
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().toggleSubstep(id, subId);
        applySnapshot(next, false);
        break;
      }
      case 'new-task-page':
        await pushView('task-edit', { id: 0 });
        break;
      case 'edit-task':
        await pushView('task-edit', { id });
        break;
      case 'select-and-back': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().selectCurrentTask(id);
        applySnapshot(next, false);
        await popView();
        showToast('已切换当前专注任务');
        break;
      }
      case 'toggle-task': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().toggleTaskDone(id);
        applySnapshot(next, false);
        break;
      }
      case 'delete-task': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().deleteTask(id);
        applySnapshot(next, false);
        showToast('已删除任务');
        break;
      }
      case 'delete-task-and-back': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().deleteTask(id);
        applySnapshot(next, false);
        await popView();
        showToast('已删除任务');
        break;
      }
      case 'toggle-done-fold':
        uiFlags.showDoneTasks = !uiFlags.showDoneTasks;
        render();
        break;
      case 'toggle-later-fold':
        uiFlags.showLaterTasks = !uiFlags.showLaterTasks;
        render();
        break;
      case 'later-to-task': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().promoteLaterToTask(id);
        applySnapshot(next, false);
        showToast('已转为正式任务');
        break;
      }
      case 'later-remove': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().deleteLaterItem(id);
        applySnapshot(next, false);
        break;
      }
      case 'stats-tab': {
        const nextTab = btn?.dataset.val === 'records' ? 'records' : 'stats';
        if (uiFlags.statsSubTab !== nextTab) {
          Acoustic.playSwitch(audioCfg());
          uiFlags.statsSubTab = nextTab;
          render();
          if (uiFlags.statsSubTab === 'records' && !uiFlags.statsPage) {
            void refreshStatsData(false);
          }
        }
        break;
      }
      case 'stats-trend-metric': {
        const nextMetric = btn?.dataset.val === 'duration' ? 'duration' : 'pomos';
        if (uiFlags.statsTrendMetric !== nextMetric) {
          Acoustic.playSwitch(audioCfg());
          uiFlags.statsTrendMetric = nextMetric;
          render();
        }
        break;
      }
      case 'stats-pick-day': {
        const day = Number(btn?.dataset.day || 0);
        if (day > 0 && uiFlags.statsSelectedDay !== day) {
          Acoustic.playSwitch(audioCfg());
          uiFlags.statsSelectedDay = day;
          render();
        }
        break;
      }
      case 'stats-filter': {
        const nextFilter = btn?.dataset.val === 'valid' ? 'valid' : 'all';
        if (uiFlags.statsFilter !== nextFilter) {
          Acoustic.playSwitch(audioCfg());
          uiFlags.statsFilter = nextFilter;
          uiFlags.statsPage = null;
          render();
          await refreshStatsData(false);
        }
        break;
      }
      case 'stats-load-more': {
        if (uiFlags.statsLoadingMore || !uiFlags.statsPage?.hasMore) break;
        uiFlags.statsLoadingMore = true;
        render();
        try {
          const client = activeIpc();
          const gen = statsQueryGen;
          const base = uiFlags.statsPage;
          const offset = base.items.length;
          const nextPage = await client.queryFocusSessions({
            limit: STATS_PAGE_SIZE,
            offset,
            filter: uiFlags.statsFilter
          });
          if (gen === statsQueryGen && client === activeIpc() && uiFlags.statsPage === base) {
            uiFlags.statsPage = {
              items: [...uiFlags.statsPage.items, ...nextPage.items],
              total: nextPage.total,
              hasMore: nextPage.hasMore,
              dayTotals: { ...uiFlags.statsPage.dayTotals, ...nextPage.dayTotals }
            };
          }
        } finally {
          uiFlags.statsLoadingMore = false;
          render();
        }
        break;
      }
      case 'open-session':
        await pushView('session-detail', { id });
        break;
      case 'delete-session': {
        if (uiFlags.sessionDeleteArmedId !== id) {
          disarmSessionDelete();
          uiFlags.sessionDeleteArmedId = id;
          Acoustic.playTap(audioCfg());
          render();
          sessionDeleteArmTimer = setTimeout(() => {
            if (uiFlags.sessionDeleteArmedId === id) {
              uiFlags.sessionDeleteArmedId = null;
              if (currentRoute().view === 'session-detail') render();
            }
          }, 3000);
          break;
        }
        disarmSessionDelete();
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().deleteSession(id);
        applySnapshot(next, false);
        await popView();
        showUndoToast('已删除记录', 'undo-delete-session');
        break;
      }
      case 'undo-delete-session': {
        clearToast();
        Acoustic.playTap(audioCfg());
        const { restored, state: next } = await activeIpc().restoreDeletedSession();
        if (restored) {
          applySnapshot(next, false);
          if (currentRoute().view === 'stats') {
            await refreshStatsData(true);
          }
          showToast('已恢复记录');
        }
        break;
      }
      case 'toggle-set': {
        const key = btn?.dataset.key as keyof AppSettings | undefined;
        if (!key) break;
        const curVal = state.settings[key];
        if (typeof curVal === 'boolean') {
          const nextVal = !curVal;
          const { state: next } = await activeIpc().updateSettings({ [key]: nextVal } as Partial<AppSettings>);
          applySnapshot(next, false);
          Acoustic.playSwitch(audioCfg());
        }
        break;
      }
      case 'set-sound-profile': {
        const val = (btn?.dataset.val ?? 'bell') as SoundProfile;
        const { state: next } = await activeIpc().updateSettings({ soundProfile: val });
        applySnapshot(next, false);
        Acoustic.playCompletion(audioCfg(), true);
        break;
      }
      case 'preview-sound': {
        Acoustic.playCompletion(audioCfg(), true);
        const labels: Record<SoundProfile, string> = {
          bell: '铜磬',
          bamboo: '竹叩',
          chord: '晴磬'
        };
        showToast(`试听：${labels[state.settings.soundProfile]}`);
        break;
      }
      case 'set-num': {
        const key = btn?.dataset.key as keyof AppSettings | undefined;
        if (!key) break;
        const delta = Number(btn?.dataset.delta ?? 0);
        const min = Number(btn?.dataset.min ?? 1);
        const max = Number(btn?.dataset.max ?? 90);
        const cur = Number(state.settings[key] ?? min);
        const nextVal = Math.min(max, Math.max(min, cur + delta));
        if (nextVal === cur) {
          Acoustic.playDetentTick(audioCfg(), false, true);
          break;
        }
        Acoustic.playSwitch(audioCfg());
        const { state: next } = await activeIpc().updateSettings({ [key]: nextVal } as Partial<AppSettings>);
        applySnapshot(next, false);
        break;
      }
      case 'set-strict': {
        const nextStrict = btn?.dataset.val === '1';
        if (state.settings.strictMode === nextStrict) break;
        Acoustic.playSwitch(audioCfg());
        const { state: next } = await activeIpc().updateSettings({ strictMode: nextStrict });
        applySnapshot(next, false);
        break;
      }
      case 'set-theme': {
        const theme = btn?.dataset.val === 'night' ? 'night' : 'day';
        if (state.settings.theme === theme) break;
        Acoustic.playSwitch(audioCfg());
        const { state: next } = await activeIpc().updateSettings({ theme });
        applySnapshot(next, false);
        break;
      }
      case 'reset-pos': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().resetWindowPositions();
        applySnapshot(next, false);
        showToast('悬浮窗位置已归位');
        break;
      }
      case 'reset-capsule-size': {
        Acoustic.playTap(audioCfg());
        const next = await activeIpc().resetCapsuleSize();
        applySnapshot(next, false);
        showToast('悬浮胶囊已恢复默认尺寸');
        break;
      }
      case 'open-repository':
        await updates.open();
        break;
      case 'cancel-update':
        if (updateStatus.phase === 'available') {
          updateStatus = { phase: 'ready' };
          render(true);
        }
        break;
      case 'check-update':
      case 'install-update': {
        if (updateStatus.phase === 'checking' || updateStatus.phase === 'installing') break;
        const install = act === 'install-update';
        const version = updateStatus.phase === 'available' ? updateStatus.version : null;
        if (install && (!version || tour.isActive() || state.runtime.state !== 'IDLE')) {
          showToast('请先结束计时或引导再安装');
          break;
        }
        updateStatus = { phase: install ? 'installing' : 'checking' };
        render(true);
        try {
          if (install && version) {
            await updates.install(version);
            updateStatus = { phase: 'ready' };
          } else {
            const next = await updates.check();
            updateStatus = next ? { phase: 'available', version: next }
              : { phase: next === null ? 'current' : 'ready' };
          }
        } catch (error) {
          updateStatus = { phase: 'failed' };
          void ipc.logFrontendError('update', String(error));
          if (String(error) === 'busy') showToast('请在计时、引导或窗口操作结束后重试');
          if (String(error) === 'changed') showToast('版本已变化，请重新检查');
        }
        if (currentRoute().view === 'settings') render(true);
        break;
      }
      case 'open-data-dir':
        await activeIpc().openDataDir();
        break;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    void ipc.logFrontendError('action', `${act}: ${message}`);
    showToast('操作失败，请重试');
  } finally {
    if (ending) finishBusy = false;
    if (transitioning) transitionBusy = false;
  }
}

/* ---------- Global DOM Listeners ---------- */
el.drawerBackdrop.addEventListener('click', (e) => {
  if (e.target === el.drawerBackdrop) closeDrawer();
});

el.modalOverlay.addEventListener('click', (e) => {
  const id = (e.target as Element).closest('button')?.id;
  if (e.target === el.modalOverlay || id === 'modalCloseBtn') void resolveFinish('cancel');
  else if (id === 'mOverlearn') void resolveFinish('overlearn');
  else if (id === 'mEarlyBreak') void resolveFinish('early_break');
  else if (id === 'mEarlyIdle') void resolveFinish('early_idle');
});

el.slipCloseBtn.addEventListener('click', closeSlip);

el.slipForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (el.slipForm.dataset.submitting === '1') return;
  const text = el.slipInput.value.trim();
  if (!text) return;
  el.slipForm.dataset.submitting = '1';
  try {
    const generation = slipGeneration;
    Acoustic.playTap(audioCfg());
    const client = activeIpc();
    const next = await client.addLaterItem(text);
    if (state && client === activeIpc()) {
      if (generation === slipGeneration) closeSlip();
      // Only the list changed. Keep the running clock, dial and controls mounted.
      state.laterItems = next.laterItems;
      showToast('已存入稍后处理 · 计时未中断');
    }
  } catch (error) {
    reportFormFailure(error);
  } finally {
    delete el.slipForm.dataset.submitting;
  }
});

document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement | null;
  const btn = target?.closest<HTMLElement>('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act ?? '';
  const id = Number(btn.dataset.id || 0);

  if (btn.classList.contains('cap-btn') || btn.classList.contains('cap-plus')) {
    btn.classList.remove('did-confirm');
    void btn.offsetWidth;
    btn.classList.add('did-confirm');
  }

  void handleAction(act, id, btn);
});

/* ---------- Global Audio Unlock on First User Gesture ---------- */
const unlockAudioOnce = () => {
  const cfg = audioCfg();
  if (cfg.enabled && cfg.volume > 0) Acoustic.unlock();
};
window.addEventListener('pointerdown', unlockAudioOnce, { capture: true, passive: true, once: true });
window.addEventListener('keydown', unlockAudioOnce, { capture: true, passive: true, once: true });
window.addEventListener('wheel', unlockAudioOnce, { capture: true, passive: true, once: true });

/* ---------- Capsule 4-Corner Single-Canvas Resizing & Native Physical Window Dragging ---------- */
function clearResizeCursor(): void {
  const hadEdge = !!el.win.dataset.resizeEdge;
  delete el.win.dataset.resizeEdge;
  if (hadEdge) wakeLoop();
  el.win.style.cursor = '';
}

function getCapsuleResizeEdgeAt(e: PointerEvent): ResizeEdge | null {
  if (
    !state ||
    tour.isActive() ||
    state.runtime.surface !== 'capsule' ||
    uiFlags.pauseWarningOpen ||
    currentRoute().view !== 'home' ||
    morph.active ||
    uiFlags.slipOpen ||
    drawerOpen ||
    !el.modalOverlay.hidden
  ) {
    return null;
  }
  const target = e.target as HTMLElement | null;
  const isControl = Boolean(target?.closest('button, input, textarea, select, [data-no-drag]'));
  return detectResizeEdge(e.clientX, e.clientY, el.win.getBoundingClientRect(), isControl);
}

function applyLocalResizeRect(g: WindowGesture, screenX: number, screenY: number): void {
  const rc = g.resizeCanvas;
  if (!rc || !g.edge || !state || morph.active) return;
  const rawDx = screenX - g.startScreenX;
  const rawDy = screenY - g.startScreenY;
  const { dx, dy } = applyResizeAxisMagnet(rawDx, rawDy);

  const origL = rc.origin.x;
  const origT = rc.origin.y;
  const origR = rc.origin.x + rc.origin.w;
  const origB = rc.origin.y + rc.origin.h;

  let left = origL;
  let right = origR;
  let top = origT;
  let bottom = origB;

  if (g.edge === 'nw' || g.edge === 'sw' || g.edge === 'w') {
    const maxL = origR - rc.minW;
    const minL = Math.max(0, origR - rc.maxW);
    left = Math.max(minL, Math.min(maxL, origL + dx));
  } else if (g.edge === 'ne' || g.edge === 'se' || g.edge === 'e') {
    const minR = origL + rc.minW;
    const maxR = Math.min(rc.canvas.w, origL + rc.maxW);
    right = Math.max(minR, Math.min(maxR, origR + dx));
  }

  if (g.edge === 'nw' || g.edge === 'ne' || g.edge === 'n') {
    const maxT = origB - rc.minH;
    const minT = Math.max(0, origB - rc.maxH);
    top = Math.max(minT, Math.min(maxT, origT + dy));
  } else if (g.edge === 'sw' || g.edge === 'se' || g.edge === 's') {
    const minB = origT + rc.minH;
    const maxB = Math.min(rc.canvas.h, origT + rc.maxH);
    bottom = Math.max(minB, Math.min(maxB, origB + dy));
  }

  const nextRect: VisualRect = {
    x: Math.round(left),
    y: Math.round(top),
    w: Math.round(Math.max(rc.minW, right - left)),
    h: Math.round(Math.max(rc.minH, bottom - top))
  };
  const prev = g.finalRect;
  if (prev && prev.x === nextRect.x && prev.y === nextRect.y &&
      prev.w === nextRect.w && prev.h === nextRect.h) return;
  g.finalRect = nextRect;

  Object.assign(el.win.style, {
    position: isTauriRuntime() ? 'absolute' : 'fixed',
    left: `${nextRect.x}px`,
    top: `${nextRect.y}px`,
    width: `${nextRect.w}px`,
    height: `${nextRect.h}px`
  });

  const showTime = state.settings.capsuleShowTime || state.runtime.state === 'PAUSED';
  const metrics = applyCapsuleMetrics(el.win, nextRect.w, nextRect.h, showTime, true);
  if (g.lastArch && g.lastArch !== metrics.archetype) {
    Acoustic.playDetentTick(audioCfg(), false, false);
  }
  g.lastArch = metrics.archetype;
  hoverEngine.refreshLayout();
}

el.win.addEventListener('pointerenter', () => {
  if (uiFlags.pauseWarningOpen) pauseWarningHover = true;
});

el.win.addEventListener('pointerleave', () => {
  if (uiFlags.pauseWarningOpen) pauseWarningHover = false;
  if (!gesture) clearResizeCursor();
});

el.win.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || e.button !== 0 || gesture || endingGesture || !state || morph.active || uiFlags.slipOpen) return;
  const target = e.target as HTMLElement;
  if (target.closest('button, input, textarea, select, [data-no-drag]')) return;
  const edge = getCapsuleResizeEdgeAt(e);
  if (!edge && !target.closest('[data-drag-handle]')) return;
  // Capture before the pointer can leave a short capsule, not after the threshold.
  try { el.win.setPointerCapture(e.pointerId); } catch { return; }
  gesture = {
    pid: e.pointerId,
    sx: e.clientX,
    sy: e.clientY,
    startScreenX: e.screenX,
    startScreenY: e.screenY,
    latestScreenX: e.screenX,
    latestScreenY: e.screenY,
    lastX: e.clientX,
    lastY: e.clientY,
    edge,
    moved: false,
    pending: null,
    dirty: false,
    resizeCanvas: null,
    finalRect: null,
    lastArch: (el.win.dataset.capArch as CapsuleArchetype) ?? null
  };
  if (edge) e.preventDefault();
});

function gestureError(error: unknown): void {
  void ipc.logFrontendError('window-gesture', String(error));
}

// Coalesce motion while an IPC is in flight for window drag.
// Capsule resize runs 100% locally inside a single static transparent canvas (0 SetWindowPos during drag!).
function pumpGesture(g: WindowGesture): void {
  if (g.edge || g.pending || gesture !== g) return;
  g.dirty = false;
  const step = ipc.stepWindowDrag().then(() => {});
  g.pending = step.catch(error => {
    gestureError(error);
    if (gesture === g) endPointerInteraction();
  }).finally(() => {
    g.pending = null;
    if (g.dirty) pumpGesture(g);
  });
}

el.win.addEventListener('pointermove', (e) => {
  const g = gesture;
  if (!g) {
    const edge = getCapsuleResizeEdgeAt(e);
    if (edge) {
      el.win.dataset.resizeEdge = edge;
      el.win.style.cursor = cursorForResizeEdge(edge);
    } else if (el.win.dataset.resizeEdge) clearResizeCursor();
    return;
  }
  if (e.pointerId !== g.pid) return;
  if (!(e.buttons & 1)) return endPointerInteraction(e);
  g.latestScreenX = e.screenX;
  g.latestScreenY = e.screenY;
  if (!g.moved) {
    const dx = Math.abs(e.screenX - g.startScreenX);
    const dy = Math.abs(e.screenY - g.startScreenY);
    if (Math.hypot(dx, dy) < 4) return;
    g.moved = true;
    tooltip.hide();
    hoverEngine.onDragStart();
    el.win.classList.add(g.edge ? 'is-resizing' : 'is-dragging');
    if (g.edge) document.body.style.cursor = cursorForResizeEdge(g.edge);
    if (tour.isActive() && !g.edge) {
      const moveX = e.clientX - g.lastX;
      const moveY = e.clientY - g.lastY;
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      tour.moveStageWindowBy(moveX, moveY);
      return;
    }
    const origin: [number, number] = [g.sx, g.sy];
    if (g.edge) {
      g.pending = (async () => {
        const canvas = await ipc.beginCapsuleResize(g.edge!, origin);
        if (!canvas) return;
        g.resizeCanvas = canvas;
        g.finalRect = { ...canvas.origin };
        if (gesture === g) {
          Object.assign(el.win.style, {
            position: isTauriRuntime() ? 'absolute' : 'fixed',
            left: `${canvas.origin.x}px`,
            top: `${canvas.origin.y}px`,
            width: `${canvas.origin.w}px`,
            height: `${canvas.origin.h}px`
          });
          if (
            isTauriRuntime() &&
            (canvas.canvas.w !== canvas.origin.w || canvas.canvas.h !== canvas.origin.h)
          ) {
            await waitForViewport(canvas.canvas, 160);
          }
          if (isTauriRuntime()) {
            await ipc.revealMorphFrame(canvas.frameId, true);
          }
          if (gesture === g) {
            applyLocalResizeRect(g, g.latestScreenX, g.latestScreenY);
          }
        }
      })()
        .catch((error) => {
          gestureError(error);
          if (gesture === g) endPointerInteraction();
        })
        .finally(() => {
          g.pending = null;
        });
    } else {
      g.pending = ipc
        .beginWindowDrag(origin)
        .catch((error) => {
          gestureError(error);
          if (gesture === g) endPointerInteraction();
        })
        .finally(() => {
          g.pending = null;
          pumpGesture(g);
        });
    }
  } else {
    if (tour.isActive() && !g.edge) {
      const moveX = e.clientX - g.lastX;
      const moveY = e.clientY - g.lastY;
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      tour.moveStageWindowBy(moveX, moveY);
      return;
    }
    if (g.edge) {
      if (g.resizeCanvas) {
        applyLocalResizeRect(g, e.screenX, e.screenY);
      }
      return;
    }
    g.dirty = true;
    pumpGesture(g);
  }
});

function clearInlineResizeBox(): void {
  if (isTauriRuntime()) {
    for (const key of ['position', 'left', 'top', 'width', 'height']) {
      el.win.style.removeProperty(key);
    }
  } else {
    el.win.style.removeProperty('width');
    el.win.style.removeProperty('height');
  }
}

function endPointerInteraction(e?: PointerEvent): void {
  const g = gesture;
  if (!g || (e && e.pointerId !== g.pid)) return;
  gesture = null;
  el.win.classList.remove('is-dragging', 'is-resizing');
  document.body.style.cursor = '';
  clearResizeCursor();
  if (el.win.hasPointerCapture(g.pid)) el.win.releasePointerCapture(g.pid);
  if (!g.moved) return;
  if (tour.isActive() && !g.edge) {
    lastGestureEndPerf = performance.now();
    hoverEngine.onDragEnd();
    tour.onUiUpdated();
    return;
  }
  endingGesture = true;
  lastGestureEndPerf = performance.now();
  void (async () => {
    try {
      await g.pending;
      if (e?.type === 'pointerup' && !morph.active) {
        if (g.edge && g.resizeCanvas) {
          applyLocalResizeRect(g, e.screenX, e.screenY);
        } else if (!g.edge) {
          await ipc.stepWindowDrag();
        }
      }
    } finally {
      if (g.edge) {
        const frameId = g.resizeCanvas?.frameId ?? 0;
        const targetSize = g.finalRect;
        let next: BootstrapState | undefined;
        let failed = false;
        try {
          next = await ipc.endCapsuleResize(targetSize);
          if (isTauriRuntime() && targetSize) await waitForViewport(targetSize, 160);
        } catch (error) {
          failed = true;
          gestureError(error);
          next = await ipc.getBootstrapState().catch(() => undefined);
        }
        try {
          clearInlineResizeBox();
          if (!morph.active && state?.runtime.surface === 'capsule') {
            if (failed && g.resizeCanvas && !isTauriRuntime()) {
              el.win.style.left = g.resizeCanvas.origin.x + 'px';
              el.win.style.top = g.resizeCanvas.origin.y + 'px';
            }
            if (next) applySnapshot(next, false);
            else render();
          }
        } finally {
          if (isTauriRuntime() && frameId > 0) {
            void ipc.revealMorphFrame(frameId, false).catch(gestureError);
          }
        }
      } else {
        await ipc.endWindowDrag();
      }
    }
  })()
    .catch(gestureError)
    .finally(() => {
      endingGesture = false;
      hoverEngine.onDragEnd();
    });
}

window.addEventListener('pointerup', endPointerInteraction, true);
window.addEventListener('pointercancel', endPointerInteraction, true);
el.win.addEventListener('lostpointercapture', endPointerInteraction);
window.addEventListener('blur', () => endPointerInteraction());

// Double-click capsule body to expand cleanly to Main Home
el.win.addEventListener('dblclick', (e) => {
  if (!state || state.runtime.surface !== 'capsule') return;
  if (gesture || performance.now() - lastGestureEndPerf < 320) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, input, [data-no-drag]')) return;
  if (target !== el.win && !target?.closest('.cap-bar')) return;
  if (detectResizeEdge(e.clientX, e.clientY, el.win.getBoundingClientRect(), false)) return;
  void switchSurface('standard');
});

// Right-click opens native Win32 context menu (disabled during isolated tour mode)
el.win.addEventListener('contextmenu', (e) => {
  if (tour.isActive()) {
    e.preventDefault();
    return;
  }
  const target = e.target as HTMLElement | null;
  if (target?.closest('input, textarea, select')) return;
  e.preventDefault();
  void ipc.showCapsuleContextMenu();
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement | null;
  const isTyping =
    !!target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable);

  if (e.key === 'Escape') {
    if (!el.modalOverlay.hidden) void resolveFinish('cancel');
    else if (uiFlags.pauseWarningOpen) void closePauseWarningCard(false);
    else if (uiFlags.homeInlineWrite) {
      uiFlags.homeInlineWrite = false;
      render();
    } else if (drawerOpen) closeDrawer();
    else if (uiFlags.slipOpen) closeSlip();
    else if (navStack.length > 1) void popView();
    return;
  }

  if (e.code === 'Space' && !isTyping && !e.altKey && !e.ctrlKey && !e.metaKey) {
    if (!el.modalOverlay.hidden || drawerOpen || currentRoute().view !== 'home' || !state) return;
    if (target?.closest('button, [role="slider"]')) return;
    const phase = state.runtime.state;
    if (phase === 'FOCUSING') {
      e.preventDefault();
      void handleAction('pause-focus', 0, null);
    } else if (phase === 'PAUSED') {
      e.preventDefault();
      void handleAction('resume-focus', 0, null);
    } else if (phase === 'IDLE') {
      e.preventDefault();
      void handleAction('start-focus', 0, null);
    }
  }
});

/* ---------- Global Error Logging & Bootstrap ---------- */
window.addEventListener('error', (ev) => {
  void ipc.logFrontendError('window.error', ev.message, ev.error?.stack);
});

window.addEventListener('unhandledrejection', (ev) => {
  const reason = ev.reason instanceof Error ? ev.reason : new Error(String(ev.reason));
  void ipc.logFrontendError('unhandledrejection', reason.message, reason.stack);
});

async function bootstrap(): Promise<void> {
  document.body.classList.toggle('is-browser-preview', !isTauriRuntime());
  document.body.classList.add('no-init-trans');

  const initial = await ipc.getBootstrapState();
  state = initial;
  if (initial.runtime.state === 'PAUSED') {
    const escSt = computePauseEscalation(
      initial.runtime.taskPausedSec,
      initial.runtime.targetSec,
      initial.runtime.confirmedSec,
      getCurrentTaskName(initial)
    );
    pauseScheduler.syncSilentWatermark(escSt.stage, initial.runtime.taskPausedSec);
  }
  render();
  requestAnimationFrame(() => document.body.classList.remove('no-init-trans'));

  if (initial.recoveryNotice) {
    showToast(initial.recoveryNotice);
  }

  await ipc.onTimerTick((tp: TimerTickPayload) => {
    if (tour.isActive()) return;
    if (!state || tp.phaseToken !== state.runtime.phaseToken) return;
    state.runtime.confirmedSec = tp.confirmedSec;
    state.runtime.pausedSec = tp.pausedSec;
    state.runtime.taskPausedSec = tp.taskPausedSec;
    state.runtime.targetSec = tp.targetSec;
    // Hidden pauses still drive the warning schedule, without painting the capsule.
    if (!state.runtime.capsuleVisible && !uiFlags.pauseWarningOpen) {
      if (canOpenPauseWarningCard()) {
        const esc = computePauseEscalation(tp.taskPausedSec, tp.targetSec, tp.confirmedSec, getCurrentTaskName(state));
        if (pauseScheduler.shouldTrigger(esc.stage, tp.taskPausedSec)) void openPauseWarningCard(esc);
      }
      return;
    }
    updateLiveClock();
  });

  await ipc.onSleepPauseIgnored(() => {
    if (!state || state.runtime.state !== 'PAUSED') return;
    const escSt = computePauseEscalation(
      state.runtime.taskPausedSec,
      state.runtime.targetSec,
      state.runtime.confirmedSec,
      getCurrentTaskName(state)
    );
    pauseScheduler.syncSilentWatermark(escSt.stage, state.runtime.taskPausedSec);
  });

  await ipc.onStateSnapshot((snap) => {
    if (tour.isActive()) return;
    applySnapshot(snap, true);
    if (currentRoute().view === 'stats' || currentRoute().view === 'session-detail') {
      void refreshStatsData(true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshIfDayRolledOver();
  });
  window.addEventListener('focus', () => {
    void refreshIfDayRolledOver();
  });

  await ipc.onWindowEnvironmentChanged(async () => {
    if (tour.isActive()) {
      tour.onUiUpdated();
      return;
    }
    tooltip.hide();
    closeSlip();
    await morph.cancel();
    render();
  });

  await ipc.onFocusCompleted(() => {
    if (tour.isActive()) return;
    Acoustic.playCompletion(audioCfg(), false);
  });

  await ipc.onBreakEnded(() => {
    if (tour.isActive()) return;
    Acoustic.playCompletion(audioCfg(), false);
  });

  await ipc.onToast(({ message }) => {
    if (tour.isActive()) return;
    showToast(message);
  });

  await ipc.onTrayToggleVisible(async () => {
    if (tour.isActive()) {
      tour.toggleDemoVisibility();
      return;
    }
    if (!state) return;
    if (state.runtime.capsuleVisible) {
      await ipc.hideWindow();
      state.runtime.capsuleVisible = false;
    } else {
      await ipc.showWindow();
      state.runtime.capsuleVisible = true;
    }
    render();
  });

  await ipc.onTrayTogglePause(async () => {
    if (tour.isActive()) return;
    if (!state) return;
    const phase = state.runtime.state;
    if (phase === 'FOCUSING') {
      await handleAction('pause-focus', 0, null);
    } else if (phase === 'PAUSED') {
      await handleAction('resume-focus', 0, null);
    } else if (phase === 'IDLE') {
      await handleAction('start-focus', 0, null);
    }
  });

  await ipc.onContextAction(async (actionId) => {
    if (tour.isActive()) return;
    if (!state) return;
    switch (actionId) {
      case 'ctx_start':
        await handleAction('start-focus', 0, null);
        break;
      case 'ctx_resume':
        await handleAction('resume-focus', 0, null);
        break;
      case 'ctx_pause':
        await handleAction('pause-focus', 0, null);
        break;
      case 'ctx_finish':
        await handleAction('finish-focus', 0, null);
        break;
      case 'ctx_finish_overlearning':
        await handleAction('finish-overlearning', 0, null);
        break;
      case 'ctx_expand':
        await handleAction('to-standard', 0, null);
        break;
      case 'ctx_capsule':
        await handleAction('to-capsule', 0, null);
        break;
      case 'ctx_hide':
        await handleAction('hide-window', 0, null);
        break;
      case 'ctx_toggle_time': {
        const { state: next } = await ipc.updateSettings({
          capsuleShowTime: !state.settings.capsuleShowTime
        });
        applySnapshot(next, false);
        break;
      }
      case 'ctx_toggle_theme': {
        const { state: next } = await ipc.updateSettings({
          theme: state.settings.theme === 'day' ? 'night' : 'day'
        });
        applySnapshot(next, false);
        break;
      }
    }
  });

  await ipc.onTourToggleVisible(() => {
    if (tour.isActive()) tour.toggleDemoVisibility();
  });

  await ipc.onTourShowWindow(() => {
    if (tour.isActive()) tour.showDemoWindow();
  });
}

void bootstrap();
