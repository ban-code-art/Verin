import { Acoustic, type AcousticConfig } from '../audio/acoustic';
import type { AppIpcClient } from '../ipc/client';
import type { BootstrapState, TimerTickPayload, TourStageBounds, VisualRect } from '../types/domain';
import { waitForViewport } from '../motion/morph';
import { esc, prefersReducedMotion } from '../utils/format';
import {
  clamp,
  computePopoverLayout,
  computeSpotlightRect,
  computeUnionRect,
  type PopoverLayout
} from './positioning';
import { TourSandboxBackend } from './sandbox';
import {
  DEMO_TASK_CLEAR_ID,
  DEMO_TASK_CLEAR_NAME,
  DEMO_TASK_VAGUE_NAME,
  TOUR_STEPS,
  type TourStepDef,
  type TourVisualCard
} from './steps';

interface GuideLayout {
  height: number;
  spot: VisualRect | null;
  radius: number;
  pop: PopoverLayout;
}

export interface TourHostHooks {
  realIpc: AppIpcClient;
  winEl: HTMLElement;
  layerEl: HTMLElement;
  getRealState: () => BootstrapState | null;
  getAudioCfg: () => AcousticConfig;
  applySandboxState: (next: BootstrapState, allowMorph: boolean) => void;
  applySandboxTick: (tp: TimerTickPayload) => void;
  resetToHomeRoute: () => void;
  closeTransientOverlays: () => void;
  isDrawerOpen: () => boolean;
  isSlipOpen: () => boolean;
  onRestoreRealState: (original: BootstrapState) => Promise<void>;
  showToast: (msg: string) => void;
}

export class InteractiveTourController {
  private active = false;
  private sandbox: TourSandboxBackend | null = null;
  private sandboxClient: AppIpcClient | null = null;
  private stepIdx = 0;
  private completedMissions = new Set<string>();
  private didHideOnce = false;
  private isDemoHidden = false;
  private stagePos: { x: number; y: number } | null = null;
  private dragAccumulatedPx = 0;
  private resizeObs: ResizeObserver | null = null;
  private rafReposition: number | null = null;
  private stage: TourStageBounds | null = null;
  private switching = false;
  private pendingStep: number | null = null;
  private layout: GuideLayout | null = null;
  private motion: { from: GuideLayout; to: GuideLayout } | null = null;
  private stepFrame: number | null = null;
  private revealTimer: ReturnType<typeof setTimeout> | null = null;
  private originalSize = { w: 0, h: 0 };
  private originalState: BootstrapState | null = null;

  // Cached overlay DOM nodes inside #tourLayer
  private maskSvg: SVGSVGElement | null = null;
  private maskPath: SVGPathElement | null = null;
  private spotlightRing: HTMLElement | null = null;
  private popoverEl: HTMLElement | null = null;

  constructor(private readonly host: TourHostHooks) {}

  public isActive(): boolean {
    return this.active;
  }

  public getSandboxIpc(): AppIpcClient | null {
    return this.sandboxClient;
  }

  public getCurrentStep(): TourStepDef | null {
    return this.active ? (TOUR_STEPS[this.stepIdx] ?? null) : null;
  }

  public async start(): Promise<void> {
    if (this.active || this.switching) return;
    const realState = this.host.getRealState();
    if (!realState) return;

    this.host.closeTransientOverlays();
    this.completedMissions.clear();
    this.didHideOnce = false;
    this.isDemoHidden = false;
    this.dragAccumulatedPx = 0;
    this.stepIdx = 0;

    // 1. Expand native transparent stage (or read current browser coordinates) BEFORE mutating layout.
    this.switching = true;
    this.originalSize = { w: innerWidth, h: innerHeight };
    this.originalState = realState;
    try {
      this.stage = await this.host.realIpc.enterTourStage();
      // Keep #floatWindow pinned at its pre-tour screen coordinates immediately so it can
      // never flash at (0, 0) while the work-area swapchain finishes resizing.
      document.body.classList.add('is-tour-active');
      this.host.winEl.style.position = 'fixed';
      this.host.winEl.style.left = `clamp(0px, 100vw - 376px, ${Math.round(this.stage.appX)}px)`;
      this.host.winEl.style.top = `clamp(0px, 100vh - ${Math.max(160, Math.round(this.originalSize.h))}px, ${Math.round(this.stage.appY)}px)`;
      if (this.stage.frameId) {
        await waitForViewport({ w: this.stage.stageW, h: this.stage.stageH }, 400);
      }
    } finally {
      this.switching = false;
    }
    const stage = this.stage;

    // 2. Create isolated in-memory sandbox backend mirroring user's read-only theme/sound prefs.
    this.sandbox = new TourSandboxBackend(realState, {
      onTick: (tp) => {
        if (this.active) this.host.applySandboxTick(tp);
      },
      onTaskSelected: (taskId) => {
        if (!this.active) return;
        const step = this.getCurrentStep();
        if (step?.id === 'define-task' && taskId === DEMO_TASK_CLEAR_ID) {
          this.completeMission('select-clear-task');
        }
        this.scheduleReposition();
      },
      onFocusMinChanged: () => {
        if (!this.active) return;
        if (this.getCurrentStep()?.id === 'vernier-dial') {
          this.completeMission('adjust-vernier');
        }
      },
      onFocusStarted: () => {
        if (!this.active) return;
        if (this.getCurrentStep()?.id === 'start-focus') {
          this.completedMissions.add('clicked-start');
          // The start command already creates the running capsule. Only advance
          // the guide; replaying the preset would reset the clock to 24:48.
          this.stepIdx++;
        }
      },
      onLaterAdded: () => {
        if (!this.active) return;
        if (this.getCurrentStep()?.id === 'single-focus') {
          this.completeMission('capture-slip');
        }
        this.scheduleReposition();
      },
      onVisibilityChanged: (visible) => {
        if (!this.active) return;
        this.isDemoHidden = !visible;
        this.syncHiddenVisuals();
        if (!visible) {
          this.didHideOnce = true;
        } else if (this.didHideOnce && this.getCurrentStep()?.id === 'capsule-control') {
          this.completeMission('hide-and-summon');
        }
        this.renderPopover();
        this.scheduleReposition();
      },
      onBreakExtended: () => {
        if (!this.active) return;
        if (this.getCurrentStep()?.id === 'rest-horizon') {
          this.completeMission('extend-rest');
        }
      },
      onBreakCycleFinished: () => {
        if (!this.active) return;
        if (this.getCurrentStep()?.id === 'cycle-review') {
          this.stepIdx++;
        }
      }
    });

    this.sandboxClient = this.sandbox.asIpcClient();
    this.active = true;
    document.body.classList.add('is-tour-active');

    // Pin #floatWindow at its exact pre-tour coordinates on the stage canvas (zero visual jump).
    this.mountStageWindowPosition(stage.appX, stage.appY, stage.stageW, stage.stageH);
    this.mountLayerDom();
    const fadeOverlayIn = Boolean(stage.frameId) && !prefersReducedMotion();
    if (fadeOverlayIn) {
      this.host.layerEl.classList.add('is-entering');
    }

    this.host.resetToHomeRoute();
    await this.goToStep(0, false);
    if (this.rafReposition !== null) {
      cancelAnimationFrame(this.rafReposition);
      this.rafReposition = null;
    }

    // Attach observers AFTER initial step layout is painted so entry never double-repositions.
    this.resizeObs = new ResizeObserver(() => {
      if (!this.switching && !this.host.winEl.classList.contains('is-morphing')) this.scheduleReposition();
    });
    this.resizeObs.observe(this.host.winEl);
    window.addEventListener('resize', this.onViewportResize);
    window.addEventListener('keydown', this.onKeyDown, true);

    if (stage.frameId) {
      await this.waitTwoFrames();
      if (this.active && this.stage === stage) {
        await this.host.realIpc.revealMorphFrame(stage.frameId, true);
      }
    }
    if (fadeOverlayIn && this.active && this.stage === stage) {
      requestAnimationFrame(() => {
        if (!this.active || this.stage !== stage) return;
        this.host.layerEl.classList.add('is-revealing');
        void this.host.layerEl.offsetWidth;
        this.host.layerEl.classList.remove('is-entering');
        if (this.revealTimer) clearTimeout(this.revealTimer);
        this.revealTimer = setTimeout(() => {
          this.revealTimer = null;
          this.host.layerEl.classList.remove('is-revealing');
        }, 220);
      });
    }
  }

  private waitTwoFrames(): Promise<void> {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  }

  public async exit(completed = false): Promise<void> {
    if (!this.active || this.switching) return;
    this.switching = true;
    this.pendingStep = null;
    this.stopMotion();
    this.layout = null;
    this.host.layerEl.inert = true;
    this.isDemoHidden = false;

    if (this.rafReposition !== null) {
      cancelAnimationFrame(this.rafReposition);
      this.rafReposition = null;
    }
    if (this.revealTimer) {
      clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    this.host.layerEl.classList.remove('is-entering', 'is-revealing');
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    window.removeEventListener('resize', this.onViewportResize);
    window.removeEventListener('keydown', this.onKeyDown, true);

    this.host.closeTransientOverlays();
    this.sandbox?.destroy();
    // Cancel while the sandbox still owns morph IPC. Never commit a demo to the real window.
    await this.host.onRestoreRealState(this.originalState!);
    this.originalState = null;
    this.sandbox = null;
    this.sandboxClient = null;

    // Cleanly tear down tour DOM & restore #floatWindow styles
    this.host.layerEl.hidden = true;
    this.host.layerEl.innerHTML = '';
    this.maskSvg = null;
    this.maskPath = null;
    this.spotlightRing = null;
    this.popoverEl = null;

    const stage = this.stage;
    const win = this.host.winEl;
    win.classList.remove('is-tour-demo-hidden');
    if (stage?.frameId) {
      // Present the restored settings page before shrinking the transparent stage.
      win.style.left = `clamp(0px, 100vw - ${this.originalSize.w}px, ${stage.appX}px)`;
      win.style.top = `clamp(0px, 100vh - ${this.originalSize.h}px, ${stage.appY}px)`;
      await waitForViewport({ w: stage.stageW, h: stage.stageH });
    }
    await this.host.realIpc.exitTourStage().catch(() => {});
    if (stage?.frameId) await waitForViewport(this.originalSize, 400);
    document.body.classList.remove('is-tour-active');
    for (const k of ['position', 'left', 'top']) win.style.removeProperty(k);
    this.stagePos = null;
    this.stage = null;
    if (stage?.frameId) {
      await this.host.realIpc.revealMorphFrame(stage.frameId, false).catch(() => {});
    }
    this.active = false;
    this.switching = false;
    this.host.layerEl.inert = false;

    this.host.showToast(
      completed
        ? '练习完成，试试自己的第一轮吧'
        : '已退出学习指南'
    );
  }

  /** Called by main.ts when user drags #floatWindow in Tour Mode (isolated stage drag). */
  public moveStageWindowBy(dx: number, dy: number): void {
    if (!this.active || this.isDemoHidden) return;
    const rect = this.host.winEl.getBoundingClientRect();
    const curX = this.stagePos?.x ?? rect.left;
    const curY = this.stagePos?.y ?? rect.top;
    const margin = 8;
    const nx = clamp(curX + dx, margin, Math.max(margin, innerWidth - rect.width - margin));
    const ny = clamp(curY + dy, margin, Math.max(margin, innerHeight - rect.height - margin));
    this.stagePos = { x: nx, y: ny };
    this.host.winEl.style.position = 'fixed';
    this.host.winEl.style.left = `${Math.round(nx)}px`;
    this.host.winEl.style.top = `${Math.round(ny)}px`;

    if (this.getCurrentStep()?.id === 'capsule-control') {
      this.dragAccumulatedPx += Math.hypot(dx, dy);
      if (this.dragAccumulatedPx >= 28) {
        this.completeMission('drag-capsule');
      }
    }
    this.stopMotion();
    this.updateOverlayGeometry();
  }

  // Measure once at the destination, before the outgoing page is reattached.
  // The mask, border and card then use the exact progress of the window.
  public beginMorph(): void {
    if (!this.active || this.switching) return;
    this.stopMotion();
    if (this.popoverEl?.dataset.stepId !== this.getCurrentStep()?.id) this.renderPopover();
    const to = this.measureLayout();
    if (to) this.motion = { from: this.layout ?? to, to };
  }

  public drawMorph(p: number): void {
    if (!this.motion) return;
    const { from, to } = this.motion;
    const mix = (a: number, b: number) => a + (b - a) * p;
    const a = from.spot, b = to.spot;
    const spot = a && b ? {
      x: mix(a.x, b.x), y: mix(a.y, b.y), w: mix(a.w, b.w), h: mix(a.h, b.h)
    } : b;
    const sameSide = from.pop.side === to.pop.side;
    const pop = sameSide ? {
      ...to.pop, x: mix(from.pop.x, to.pop.x), y: mix(from.pop.y, to.pop.y),
      arrowOffset: mix(from.pop.arrowOffset, to.pop.arrowOffset)
    } : p < 0.5 ? from.pop : to.pop;
    // When there isn't room on the old side, don't fly across the controls.
    if (!sameSide && this.popoverEl) this.popoverEl.style.opacity = String(Math.abs(2 * p - 1));
    this.paintLayout({ height: mix(from.height, to.height), spot, radius: mix(from.radius, to.radius), pop });
  }

  private stopMotion(): void {
    if (this.stepFrame !== null) cancelAnimationFrame(this.stepFrame);
    this.stepFrame = null;
    this.motion = null;
    if (this.popoverEl) {
      this.popoverEl.style.opacity = '';
      this.popoverEl.style.height = '';
      this.popoverEl.classList.remove('is-resizing');
    }
  }

  public onMorphSettled(): void {
    if (!this.active || this.switching) return;
    this.stopMotion();
    this.syncStagePosFromDom();
    this.updateOverlayGeometry();
    if (this.pendingStep !== null) {
      const step = this.pendingStep;
      this.pendingStep = null;
      void this.goToStep(step);
    }
  }

  public onUiUpdated(): void {
    if (!this.active || this.switching || this.host.winEl.classList.contains('is-morphing')) return;
    this.syncStagePosFromDom();
    this.scheduleReposition();
  }

  /** Triggered by real global hotkey Alt+H (from Rust) or local Alt+H during tour. */
  public toggleDemoVisibility(): void {
    if (!this.active || !this.sandbox) return;
    const nextVisible = this.isDemoHidden;
    const snap = this.sandbox.setCapsuleVisible(nextVisible);
    this.host.applySandboxState(snap, false);
    Acoustic.playTap(this.host.getAudioCfg());
  }

  public showDemoWindow(): void {
    if (!this.active || !this.isDemoHidden) return;
    this.toggleDemoVisibility();
  }

  /** Triggered by real Vernier Dial live interaction so mission checks off immediately. */
  public notifyVernierAdjusted(): void {
    if (!this.active) return;
    if (this.getCurrentStep()?.id === 'vernier-dial') {
      this.completeMission('adjust-vernier');
    }
  }

  public async next(): Promise<void> {
    if (!this.active) return;
    if (this.stepIdx >= TOUR_STEPS.length - 1) {
      await this.exit(true);
      return;
    }
    await this.goToStep(this.stepIdx + 1, true);
  }

  public async prev(): Promise<void> {
    if (!this.active || this.stepIdx <= 0) return;
    await this.goToStep(this.stepIdx - 1, true);
  }

  public async goToStep(index: number, allowMorph = true): Promise<void> {
    if (!this.active || !this.sandbox || this.switching) return;
    if (allowMorph && this.host.winEl.classList.contains('is-morphing')) {
      this.pendingStep = index;
      return;
    }
    const clampedIdx = clamp(index, 0, TOUR_STEPS.length - 1);
    const step = TOUR_STEPS[clampedIdx]!;
    this.stepIdx = clampedIdx;
    this.isDemoHidden = false;
    this.syncHiddenVisuals();
    this.host.closeTransientOverlays();
    this.host.resetToHomeRoute();

    let nextState: BootstrapState;
    switch (step.id) {
      case 'intro-rhythm':
        nextState = this.sandbox.setIdleStandard(false);
        break;
      case 'define-task':
        nextState = this.sandbox.setIdleStandard(this.completedMissions.has('select-clear-task'));
        break;
      case 'vernier-dial':
      case 'start-focus':
        nextState = this.sandbox.setIdleStandard(true);
        break;
      case 'single-focus':
      case 'capsule-control':
        nextState = this.sandbox.ensureFocusingCapsule();
        break;
      case 'rest-horizon':
        nextState = this.sandbox.enterShortBreakDemo();
        Acoustic.playCompletion(this.host.getAudioCfg(), false);
        break;
      case 'cycle-review':
        nextState = this.sandbox.enterBreakDoneDemo();
        break;
      case 'tour-ready':
        nextState = this.sandbox.setIdleStandard(true);
        break;
    }

    this.stopMotion();
    const changingSurface = this.host.winEl.dataset.surface !== nextState.runtime.surface;
    this.host.applySandboxState(nextState, allowMorph);
    if (changingSurface && allowMorph) return;
    this.renderPopover();
    const next = this.measureLayout();
    if (!next) return;
    if (!this.layout || prefersReducedMotion()) {
      this.paintLayout(next);
      return;
    }
    this.motion = { from: this.layout, to: next };
    const start = performance.now();
    const tick = (now: number) => {
      const t = clamp((now - start) / 165, 0, 1);
      this.drawMorph(t * t * (3 - 2 * t));
      if (t < 1) this.stepFrame = requestAnimationFrame(tick);
      else {
        this.stopMotion();
        this.updateOverlayGeometry();
      }
    };
    this.stepFrame = requestAnimationFrame(tick);
  }

  private completeMission(key: string): void {
    if (this.completedMissions.has(key)) return;
    this.completedMissions.add(key);
    Acoustic.playTap(this.host.getAudioCfg());
    this.renderPopover();
    this.scheduleReposition();
  }

  private mountStageWindowPosition(appX: number, appY: number, stageW: number, stageH: number): void {
    const winW = 376;
    const winH = Math.max(430, this.host.winEl.getBoundingClientRect().height || 450);
    const availW = Math.max(innerWidth, stageW || innerWidth);
    const availH = Math.max(innerHeight, stageH || innerHeight);
    // Preserve exact pre-tour coordinates within the work area so entry never jolts away from the bridge frame.
    const x = clamp(appX, 0, Math.max(0, availW - winW));
    const y = clamp(appY, 0, Math.max(0, availH - winH));
    this.stagePos = { x, y };
    this.host.winEl.style.position = 'fixed';
    this.host.winEl.style.left = `${Math.round(x)}px`;
    this.host.winEl.style.top = `${Math.round(y)}px`;
  }

  private syncStagePosFromDom(): void {
    if (this.host.winEl.classList.contains('is-morphing') || this.isDemoHidden) return;
    const win = this.host.winEl;
    const r = { left: win.offsetLeft, top: win.offsetTop, width: win.offsetWidth, height: win.offsetHeight };
    if (r.width <= 0 || r.height <= 0) return;
    const x = clamp(r.left, 0, Math.max(0, innerWidth - r.width));
    const y = clamp(r.top, 0, Math.max(0, innerHeight - r.height));
    this.stagePos = { x, y };
    this.host.winEl.style.position = 'fixed';
    this.host.winEl.style.left = `${Math.round(x)}px`;
    this.host.winEl.style.top = `${Math.round(y)}px`;
  }

  private syncHiddenVisuals(): void {
    this.host.winEl.classList.toggle('is-tour-demo-hidden', this.isDemoHidden);
  }

  private mountLayerDom(): void {
    const layer = this.host.layerEl;
    layer.innerHTML = `
      <svg class="tour-mask-svg" aria-hidden="true">
        <path class="tour-mask-path" fill-rule="evenodd"></path>
      </svg>
      <div class="tour-spotlight-ring" aria-hidden="true"></div>
      <aside class="tour-popover" role="dialog" aria-modal="false" aria-label="番茄学习指南"></aside>
    `;
    layer.hidden = false;

    this.maskSvg = layer.querySelector<SVGSVGElement>('.tour-mask-svg');
    this.maskPath = layer.querySelector<SVGPathElement>('.tour-mask-path');
    this.spotlightRing = layer.querySelector<HTMLElement>('.tour-spotlight-ring');
    this.popoverEl = layer.querySelector<HTMLElement>('.tour-popover');

    this.popoverEl?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tour-act]');
      if (!btn) return;
      const act = btn.dataset.tourAct;
      if (act === 'next') void this.next();
      else if (act === 'prev') void this.prev();
      else if (act === 'skip' || act === 'exit') void this.exit(false);
      else if (act === 'toggle-demo-hide') this.toggleDemoVisibility();
      else if (act === 'jump-step') {
        const idx = Number(btn.dataset.stepIdx ?? 0);
        void this.goToStep(idx, true);
      }
    });
  }

  private renderVisualCard(kind: TourVisualCard): string {
    switch (kind) {
      case 'rhythm':
        return `
          <div class="tour-card-box tour-rhythm-strip">
            <div class="tr-flow">
              <span class="tr-chip is-focus">学 25 分钟</span>
              <span class="tr-arrow">→</span>
              <span class="tr-chip is-rest">歇 5 分钟</span>
              <span class="tr-times">×4</span>
              <span class="tr-arrow">→</span>
              <span class="tr-chip is-long">歇 20 分钟</span>
            </div>
            <div class="tr-note">学习和休息的时间都可以在设置里调</div>
          </div>
        `;
      case 'task-contrast':
        return `
          <div class="tour-card-box tour-contrast">
            <div class="tc-row is-bad">
              <span class="tc-badge">✕ 模糊</span>
              <span class="tc-text">${esc(DEMO_TASK_VAGUE_NAME)}</span>
            </div>
            <div class="tc-row is-good">
              <span class="tc-badge">✓ 清晰</span>
              <span class="tc-text">${esc(DEMO_TASK_CLEAR_NAME)}</span>
            </div>
          </div>
        `;
      case 'single-focus-rule':
        return `
          <div class="tour-card-box tour-rule-card">
            <div class="trc-head">
              <span class="trc-dot"></span>
              <span>先做眼前的事</span>
            </div>
            <div class="trc-grid">
              <div class="trc-col is-allow">
                <strong>✓ 现在做</strong>
                <span>读单词、看例句、默写</span>
              </div>
              <div class="trc-col is-block">
                <strong>✕ 稍后做</strong>
                <span>还书、回消息、买文具</span>
              </div>
            </div>
          </div>
        `;
      case 'rest-guide':
        return `
          <div class="tour-card-box tour-rest-grid">
            <div class="trg-col is-good">
              <strong>✓ 试试看</strong>
              <span>离开屏幕 · 站起走动 · 喝水 · 拉伸肩颈 · 远眺</span>
            </div>
            <div class="trg-col is-caution">
              <strong>✕ 先放一放</strong>
              <span>刷视频、玩游戏、开始新作业</span>
            </div>
          </div>
        `;
      case 'review-prompts':
        return `
          <div class="tour-card-box tour-review-list">
            <div class="trl-item"><span>01</span>我记住了哪些单词？</div>
            <div class="trl-item"><span>02</span>哪些还容易拼错？</div>
            <div class="trl-item"><span>03</span>下次先复习哪几个？</div>
          </div>
        `;
      default:
        return '';
    }
  }

  private renderPopover(): void {
    if (!this.popoverEl) return;
    const step = this.getCurrentStep();
    if (!step) return;

    const total = TOUR_STEPS.length;
    const isFirst = this.stepIdx === 0;
    const isLast = this.stepIdx === total - 1;
    const accentCls = step.accent === 'celadon' ? 'is-celadon' : '';
    const hotkey = esc(this.sandbox?.snapshot().effectiveHotkey ?? 'Alt+H');

    const progressPips = TOUR_STEPS.map(
      (s, i) =>
        `<button type="button" class="tour-pip ${i < this.stepIdx ? 'is-done' : i === this.stepIdx ? 'is-cur' : ''}" data-tour-act="jump-step" data-step-idx="${i}" aria-label="第 ${i + 1} 步：${esc(s.category)}" title="${esc(s.category)}"></button>`
    ).join('');

    const missionsHtml = step.missions?.length
      ? `<div class="tour-missions">${step.missions
          .map((m) => {
            const done = this.completedMissions.has(m.key);
            const text = done ? m.doneText : m.pendingText.replace('Alt+H', hotkey);
            return `
              <div class="tour-mission ${done ? 'is-done' : ''}">
                <span class="tm-icon" aria-hidden="true">${done ? '✓' : ''}</span>
                <span class="tm-text">${esc(text)}</span>
              </div>
            `;
          })
          .join('')}</div>`
      : '';

    const hideDemoActionHtml =
      step.id === 'capsule-control'
        ? `<div class="tour-inline-action">
            ${
              this.isDemoHidden
                ? `<div class="tour-hidden-banner">小窗已隐藏，计时还在继续</div>
                   <button type="button" class="btn primary tour-summon-btn" data-tour-act="toggle-demo-hide">显示小窗 (${hotkey})</button>`
                : `<button type="button" class="btn subtle tour-hide-btn" data-tour-act="toggle-demo-hide">隐藏小窗 (${hotkey})</button>`
            }
          </div>`
        : '';

    this.popoverEl.className = `tour-popover ${accentCls}`;
    this.popoverEl.dataset.stepId = step.id;
    this.popoverEl.innerHTML = `
      <span class="tour-arrow" aria-hidden="true"></span>
      <div class="tour-progress-rail" role="tablist" aria-label="引导进度">${progressPips}</div>
      <div class="tour-head">
        <span class="tour-kicker">${String(this.stepIdx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')} · ${esc(step.category)}</span>
        <div class="tour-head-actions">
          ${!isLast ? `<button type="button" class="tour-skip-btn" data-tour-act="skip">跳过</button>` : ''}
          <button type="button" class="tour-close-btn" data-tour-act="exit" title="退出引导 (Esc)" aria-label="退出引导">
            <svg viewBox="0 0 20 20"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>
          </button>
        </div>
      </div>
      <h3 class="tour-title">${esc(step.title)}</h3>
      <p class="tour-body">${esc(step.body)}</p>
      ${this.renderVisualCard(step.visualCard)}
      ${missionsHtml}
      ${hideDemoActionHtml}
      <div class="tour-foot">
        <span class="tour-sandbox-tag">练习不计入记录</span>
        <div class="tour-foot-btns">
          ${!isFirst ? `<button type="button" class="btn ghost tour-prev-btn" data-tour-act="prev">上一步</button>` : ''}
          <button type="button" class="btn ${step.accent === 'celadon' ? 'celadon' : 'primary'} tour-next-btn" data-tour-act="next">
            ${esc(step.nextLabel ?? (isLast ? '完成引导' : '下一步'))}
          </button>
        </div>
      </div>
    `;
  }

  private resolveTargetRect(step: TourStepDef): { rect: VisualRect | null; radius: number } {
    if (this.isDemoHidden) return { rect: null, radius: 18 };

    // On Step 2, if the user opened the real task switcher drawer, spotlight the drawer itself!
    if (step.id === 'define-task' && this.host.isDrawerOpen()) {
      const sheet = document.getElementById('drawerSheet');
      if (sheet) {
        const r = sheet.getBoundingClientRect();
        // Ignore modalSheetUp's transient translation when targeting the drawer.
        const transform = getComputedStyle(sheet).transform;
        const dy = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
        if (r.width > 0 && r.height > 0) {
          return { rect: { x: r.left, y: r.top - dy, w: r.width, h: r.height }, radius: 18 };
        }
      }
    }

    const rects: VisualRect[] = [];
    for (const sel of step.targetSelectors) {
      const node =
        sel === '#floatWindow'
          ? this.host.winEl
          : this.host.winEl.querySelector<HTMLElement>(sel);
      if (!node) continue;
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      }
    }

    // If the interruption slip is open on Step 5, include it inside the capsule spotlight cleanly.
    if (step.id === 'single-focus' && this.host.isSlipOpen()) {
      const slip = document.getElementById('capSlip');
      if (slip && !slip.hidden) {
        const sr = slip.getBoundingClientRect();
        if (sr.width > 0 && sr.height > 0) {
          rects.push({ x: sr.left, y: sr.top, w: sr.width, h: sr.height });
        }
      }
    }

    let union = computeUnionRect(rects);
    if (!union && step.fallbackSelector) {
      const fb =
        step.fallbackSelector === '#floatWindow'
          ? this.host.winEl
          : this.host.winEl.querySelector<HTMLElement>(step.fallbackSelector);
      if (fb) {
        const r = fb.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          union = { x: r.left, y: r.top, w: r.width, h: r.height };
        }
      }
    }
    return { rect: union, radius: step.spotlightRadius };
  }

  private scheduleReposition(): void {
    if (!this.active || this.switching || this.rafReposition !== null) return;
    this.rafReposition = requestAnimationFrame(() => {
      this.rafReposition = null;
      this.updateOverlayGeometry();
    });
  }

  private updateOverlayGeometry(): void {
    if (this.motion || this.host.winEl.classList.contains('is-morphing')) return;
    const layout = this.measureLayout();
    if (layout) this.paintLayout(layout);
  }

  private measureLayout(): GuideLayout | null {
    const step = this.getCurrentStep();
    if (!step || this.switching || !this.popoverEl || !this.maskSvg) return null;
    const vw = innerWidth;
    const vh = innerHeight;
    this.maskSvg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);

    const { rect: rawTarget, radius: rawRadius } = this.resolveTargetRect(step);
    const spotlight = rawTarget
      ? computeSpotlightRect(rawTarget, { w: vw, h: vh }, step.spotlightPad)
      : null;

    // Measure popover natural size and compute collision-free, viewport-clamped position.
    const popW = this.popoverEl.offsetWidth;
    const popH = this.popoverEl.offsetHeight;
    // Keep the guide beside the same window edge. Only the arrow follows
    // each control. Hiding the demo shouldn't teleport the card to the center.
    const win = this.host.winEl;
    const box = { x: win.offsetLeft, y: win.offsetTop, w: win.offsetWidth, h: win.offsetHeight };
    const preferred = this.layout?.pop.side;
    const pop = computePopoverLayout(box, box, { w: popW, h: popH }, { w: vw, h: vh },
      preferred === 'left' || preferred === 'right' ? preferred : 'right');
    if (!spotlight) pop.arrowEdge = 'none';
    else if (pop.side === 'left' || pop.side === 'right') {
      pop.arrowOffset = clamp(spotlight.y + spotlight.h / 2 - pop.y, 22, popH - 22);
    } else {
      pop.arrowOffset = clamp(spotlight.x + spotlight.w / 2 - pop.x, 22, popW - 22);
    }
    return { height: popH, spot: spotlight, radius: spotlight ? Math.min(rawRadius, spotlight.w / 2, spotlight.h / 2) : 0, pop };
  }

  private paintLayout(frame: GuideLayout): void {
    if (!this.maskPath || !this.spotlightRing || !this.popoverEl) return;
    this.layout = frame;
    if (this.motion) {
      this.popoverEl.classList.add('is-resizing');
      this.popoverEl.style.height = frame.height + 'px';
    }
    const { spot, radius: r, pop: layout } = frame;
    const outer = `M0 0H${innerWidth}V${innerHeight}H0Z`;
    this.spotlightRing.hidden = !spot;
    if (spot) {
      const { x, y, w, h } = spot;
      const right = x + w, bottom = y + h;
      this.maskPath.setAttribute('d', outer +
        `M${x+r} ${y}H${right-r}A${r} ${r} 0 0 1 ${right} ${y+r}` +
        `V${bottom-r}A${r} ${r} 0 0 1 ${right-r} ${bottom}` +
        `H${x+r}A${r} ${r} 0 0 1 ${x} ${bottom-r}` +
        `V${y+r}A${r} ${r} 0 0 1 ${x+r} ${y}Z`);
      this.spotlightRing.classList.toggle('is-celadon', this.getCurrentStep()?.accent === 'celadon');
      Object.assign(this.spotlightRing.style, {
        left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', borderRadius: r + 'px'
      });
    } else this.maskPath.setAttribute('d', outer);

    this.popoverEl.style.left = `${layout.x}px`;
    this.popoverEl.style.top = `${layout.y}px`;
    this.popoverEl.dataset.arrowEdge = layout.arrowEdge;

    const arrow = this.popoverEl.querySelector<HTMLElement>('.tour-arrow');
    if (arrow) {
      if (layout.arrowEdge === 'left' || layout.arrowEdge === 'right') {
        arrow.style.top = `${layout.arrowOffset}px`;
        arrow.style.left = '';
      } else if (layout.arrowEdge === 'top' || layout.arrowEdge === 'bottom') {
        arrow.style.left = `${layout.arrowOffset}px`;
        arrow.style.top = '';
      }
    }
  }

  private readonly onViewportResize = (): void => {
    if (!this.active) return;
    this.syncStagePosFromDom();
    this.scheduleReposition();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.active) return;

    // Support Alt+H inside browser preview / WebView focus too!
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      e.stopPropagation();
      this.toggleDemoVisibility();
      return;
    }

    if (e.key === 'Escape') {
      // Let open drawer or interruption slip close first before exiting the tour.
      if (this.host.isDrawerOpen() || this.host.isSlipOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      void this.exit(false);
    }
  };
}
