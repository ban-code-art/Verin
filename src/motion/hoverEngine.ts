import type { CapsuleArchetype, PomodoroPhase, WindowSurface } from '../types/domain';
import { clamp01, easeOutCubic, mapRange } from '../utils/format';

interface CachedCapsuleDom {
  bar: HTMLElement;
  spec: HTMLElement | null;
  taskWrap: HTMLElement | null;
  loopTrack: HTMLElement | null;
  taskMain: HTMLElement | null;
  bay: HTMLElement | null;
  tray: HTMLElement | null;
  hl: HTMLElement | null;
  tools: HTMLElement | null;
  btns: HTMLElement[];
  sep: HTMLElement | null;
  trayCollapsedW: number;
  trayFullW: number;
  cachedWrapW: number;
  cachedOverlap: number;
}

export interface HoverContext {
  getSurface: () => WindowSurface;
  getPhase: () => PomodoroPhase;
  isHomeView: () => boolean;
  wakeLoop: () => void;
}

/**
 * Production Capsule Hover & Seamless Marquee Engine (v2):
 * - Plus-only hover trigger: hovering the capsule body or corners NEVER pops out shortcuts;
 *   only entering `.cap-plus` opens the shortcut drawer, which stays open across `.cap-bay`
 *   and collapses cleanly 95ms after leaving `.cap-bay`.
 * - Preserves existing `PAUSED` always-open behavior 100% untouched.
 * - Supports all 5 capsule archetypes (compact / wide / mini-card / note-card / studio-card),
 *   including 2D magnetic highlight gliding in the 2x2 studio keypad.
 * - Drives seamless one-way circular marquee for overflowing single-line titles (zero rewind,
 *   smooth velocity deceleration when interacting, auto-disabled in multi-line cards).
 */
export class CapsuleHoverEngine {
  public p = 0;
  private v = 0;
  private target = 0;

  private hlX = 0;
  private hlVX = 0;
  private hlTargetX = 0;
  private hlY = 3;
  private hlVY = 0;
  private hlTargetY = 3;
  private hlW = 29;
  private hlVW = 0;
  private hlTargetW = 29;
  private hlH = 29;
  private hlVH = 0;
  private hlTargetH = 29;
  private hlOp = 0;
  private hlVOp = 0;
  private hlTargetOp = 0;
  private hlInit = false;
  private hoveredBtn: HTMLElement | null = null;

  private pointerInsideBay = false;
  private intentTimer: ReturnType<typeof setTimeout> | null = null;
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;
  private postDragTimer: ReturnType<typeof setTimeout> | null = null;
  public dragLocked = false;
  private postDragUntil = 0;

  // Seamless one-way circular loop marquee state
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private mqOffset = 0;
  private mqCycleW = 0;
  private mqCanLoop = false;
  private mqPauseTimer = 1.6;
  private mqVel = 0;

  private dom: CachedCapsuleDom | null = null;

  constructor(
    private readonly winEl: HTMLElement,
    private readonly viewportEl: HTMLElement,
    private readonly ctx: HoverContext
  ) {
    this.bindWindowEvents();
    this.reducedMotion.addEventListener('change', () => this.ctx.wakeLoop());
  }

  private getArchetype(): CapsuleArchetype {
    return (this.winEl.dataset.capArch as CapsuleArchetype) || 'compact';
  }

  private isPermanentDock(): boolean {
    const arch = this.getArchetype();
    return arch === 'wide' || arch === 'studio-card';
  }

  private bindWindowEvents(): void {
    document.addEventListener('pointerleave', () => {
      if (this.pointerInsideBay) this.onPointerLeave();
    });

    this.winEl.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.winEl.addEventListener('pointerleave', () => this.onPointerLeave());

    this.winEl.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement | null;
      const b = target?.closest<HTMLElement>('.cap-btn, .cap-plus');
      if (b) {
        b.classList.add('is-pressed');
        const release = () => {
          b.classList.remove('is-pressed');
          window.removeEventListener('pointerup', release);
          window.removeEventListener('pointercancel', release);
        };
        window.addEventListener('pointerup', release);
        window.addEventListener('pointercancel', release);
      }
    });
  }

  private clearTimers(): void {
    if (this.intentTimer) {
      clearTimeout(this.intentTimer);
      this.intentTimer = null;
    }
    if (this.leaveTimer) {
      clearTimeout(this.leaveTimer);
      this.leaveTimer = null;
    }
    if (this.postDragTimer) {
      clearTimeout(this.postDragTimer);
      this.postDragTimer = null;
    }
  }

  private cacheDom(): void {
    const bar = this.viewportEl.querySelector<HTMLElement>('.cap-bar');
    if (!bar) {
      this.dom = null;
      this.mqCanLoop = false;
      return;
    }
    const taskWrap = bar.querySelector<HTMLElement>('.cap-task-wrap');
    const loopTrack = taskWrap?.querySelector<HTMLElement>('[data-cap-loop-track]') ?? null;
    const taskMain = loopTrack?.querySelector<HTMLElement>('.cap-task') ?? null;
    const bay = bar.querySelector<HTMLElement>('.cap-bay');
    const btns = Array.from(bar.querySelectorAll<HTMLElement>('.cap-btn'));
    const sep = bar.querySelector<HTMLElement>('.cap-sep');
    const cs = getComputedStyle(this.winEl);
    const parsePx = (prop: string, fallback: number): number => {
      const v = parseFloat(cs.getPropertyValue(prop));
      return Number.isFinite(v) && v > 0 ? v : fallback;
    };

    const btnW = parsePx('--cap-tool-w', 28);
    const plusW = parsePx('--cap-btn-size', 29);
    const toolsGap = parsePx('--cap-tools-gap', 2);
    const sepMargin = parsePx('--cap-sep-m', 3);
    const trayCollapsedW = parsePx('--cap-tray-w', plusW + 4);
    const sepTotalW = sep ? 1 + sepMargin * 2 : 0;
    const toolsW = btns.length * btnW + Math.max(0, btns.length - 1) * toolsGap + 2;
    const computedTrayFullW = btns.length > 0 ? toolsW + sepTotalW + plusW + 4 : trayCollapsedW;
    const bayLayoutW = bay?.offsetWidth ?? 0;
    const trayFullW = btns.length > 0 ? Math.max(computedTrayFullW, bayLayoutW) : trayCollapsedW;
    const wrapRect = taskWrap?.getBoundingClientRect() ?? null;
    const bayRect = bay?.getBoundingClientRect() ?? null;
    const cachedWrapW = taskWrap?.offsetWidth || (wrapRect ? wrapRect.width : 160);
    const cachedOverlap =
      wrapRect && bayRect
        ? Math.max(0, wrapRect.right - bayRect.left)
        : Math.max(0, trayFullW - (trayCollapsedW + 9));

    this.dom = {
      bar,
      spec: bar.querySelector<HTMLElement>('.cap-specular-track'),
      taskWrap,
      loopTrack,
      taskMain,
      bay,
      tray: bar.querySelector<HTMLElement>('.cap-bay-tray'),
      hl: bar.querySelector<HTMLElement>('.cap-pill-hl'),
      tools: bar.querySelector<HTMLElement>('.cap-tools'),
      btns,
      sep,
      trayCollapsedW,
      trayFullW,
      cachedWrapW,
      cachedOverlap
    };

    this.syncMarqueeMetrics();
  }

  private syncMarqueeMetrics(): void {
    const d = this.dom;
    if (!d?.taskWrap) {
      this.mqCanLoop = false;
      return;
    }
    const isPauseMarquee = d.taskWrap.classList.contains('is-marquee');
    const safeLines = Number(this.winEl.dataset.capLines || '1');
    const isMulti = safeLines > 1 && !isPauseMarquee;
    d.taskWrap.classList.toggle('is-multi', isMulti);

    if (isPauseMarquee || isMulti || !d.loopTrack || !d.taskMain) {
      this.mqCanLoop = false;
      this.mqOffset = 0;
      this.mqVel = 0;
      d.taskWrap.classList.remove('is-looping');
      if (d.loopTrack) d.loopTrack.style.transform = '';
      return;
    }

    const textW = d.taskMain.offsetWidth;
    const wrapW = d.taskWrap.clientWidth || d.cachedWrapW;
    if (textW > wrapW + 3) {
      this.mqCanLoop = true;
      this.mqCycleW = textW + 44; // exact 44px clone gap in surfaces.css
      d.taskWrap.classList.add('is-looping');
      if (this.mqOffset >= this.mqCycleW) this.mqOffset = 0;
      d.loopTrack.style.transform = `translate3d(${-this.mqOffset.toFixed(2)}px, 0, 0)`;
    } else {
      this.mqCanLoop = false;
      this.mqOffset = 0;
      this.mqVel = 0;
      d.taskWrap.classList.remove('is-looping');
      d.loopTrack.style.transform = 'translate3d(0, 0, 0)';
    }
  }

  public refreshLayout(): void {
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) return;
    this.cacheDom();
    this.hlInit = false;
    if (!this.dragLocked) {
      const alwaysOpen = this.ctx.getPhase() === 'PAUSED' || this.isPermanentDock();
      if (alwaysOpen) {
        this.target = 1;
        this.p = 1;
        this.v = 0;
      } else if (!this.pointerInsideBay) {
        this.target = 0;
      }
    }
    this.applyVisuals(this.p);
    this.ctx.wakeLoop();
  }

  public syncAfterRender(enteringCapsule = false): void {
    this.cacheDom();
    this.hlInit = false;
    this.hoveredBtn = null;
    this.hlTargetOp = 0;
    this.hlOp = 0;
    this.mqOffset = 0;
    this.mqPauseTimer = 1.6;
    this.mqVel = 0;

    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) {
      this.winEl.classList.remove('is-hover-awake');
      return;
    }

    const alwaysOpen = this.ctx.getPhase() === 'PAUSED' || this.isPermanentDock();
    if (alwaysOpen) {
      this.target = 1;
      if (enteringCapsule || this.isPermanentDock()) {
        this.p = 1;
        this.v = 0;
      }
    } else {
      const bay = this.dom?.bay;
      const plus = bay?.querySelector<HTMLElement>('.cap-plus');
      const overPlus = Boolean(!enteringCapsule && !this.dragLocked && plus?.matches(':hover'));
      const overBay = Boolean(!enteringCapsule && !this.dragLocked && bay?.matches(':hover'));
      this.pointerInsideBay = overBay;
      if (overPlus || (overBay && this.p > 0.25)) {
        this.target = 1;
      } else {
        this.target = 0;
      }
    }

    this.applyVisuals(this.p);
    this.ctx.wakeLoop();
  }

  public forceYield(): void {
    this.clearTimers();
    this.pointerInsideBay = false;
    this.p = 0;
    this.v = 0;
    this.target = 0;
    this.hlOp = 0;
    this.hlTargetOp = 0;
    this.winEl.classList.remove('is-hover-awake');
  }

  public setTarget(nextTarget: number, instant = false): void {
    this.target = nextTarget;
    if (instant || this.reducedMotion.matches) {
      this.p = nextTarget;
      this.v = 0;
      if (nextTarget === 0) {
        this.hlOp = 0;
        this.hlTargetOp = 0;
      }
      this.applyVisuals(this.p);
    } else {
      this.ctx.wakeLoop();
    }
  }

  public onDragStart(): void {
    this.dragLocked = true;
    this.clearTimers();
    this.pointerInsideBay = false;
    this.hlTargetOp = 0;
    this.hoveredBtn = null;
    if (!this.isPermanentDock()) {
      this.p = 0;
      this.v = 0;
      this.target = 0;
      this.winEl.classList.remove('is-hover-awake');
      this.applyVisuals(0);
    } else {
      this.applyVisuals(1);
    }
  }

  public onDragEnd(): void {
    this.dragLocked = false;
    this.postDragUntil = performance.now() + 200;
    if (this.postDragTimer) clearTimeout(this.postDragTimer);
    this.postDragTimer = setTimeout(() => {
      this.postDragTimer = null;
      if (this.dragLocked || this.ctx.getSurface() !== 'capsule') return;
      if (this.ctx.getPhase() === 'PAUSED' || this.isPermanentDock()) {
        this.setTarget(1);
        return;
      }
      const plus = this.dom?.bay?.querySelector<HTMLElement>('.cap-plus');
      const overPlus = Boolean(plus?.matches(':hover'));
      this.pointerInsideBay = overPlus;
      this.setTarget(overPlus ? 1 : 0);
    }, 210);
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView() || this.dragLocked) return;

    const r = this.winEl.getBoundingClientRect();
    const localX = Math.max(0, Math.min(r.width, e.clientX - r.left));
    this.winEl.style.setProperty('--cap-mx', `${localX.toFixed(1)}px`);

    const targetEl = e.target as HTMLElement | null;
    const overCorner = Boolean(this.winEl.dataset.resizeEdge);
    const overPlus = Boolean(targetEl?.closest('.cap-plus'));
    const overBay = Boolean(targetEl?.closest('.cap-bay'));
    const alwaysOpen = this.ctx.getPhase() === 'PAUSED' || this.isPermanentDock();

    if (alwaysOpen) {
      this.pointerInsideBay = overBay;
      if (this.target !== 1) this.setTarget(1);
      this.updateMagneticHighlight(overCorner ? null : targetEl);
      return;
    }

    if (overCorner) {
      this.pointerInsideBay = false;
      if (this.intentTimer) {
        clearTimeout(this.intentTimer);
        this.intentTimer = null;
      }
      if (this.target !== 0) this.setTarget(0);
      this.updateMagneticHighlight(null);
      return;
    }

    // Plus-only opening rule: only hovering `.cap-plus` opens the shortcut drawer;
    // once open, gliding across `.cap-bay` keeps it open cleanly.
    if (overPlus) {
      this.pointerInsideBay = true;
      if (this.leaveTimer) {
        clearTimeout(this.leaveTimer);
        this.leaveTimer = null;
      }
      if (this.target !== 1 && performance.now() >= this.postDragUntil) {
        if (this.p > 0.06) {
          this.clearTimers();
          this.setTarget(1);
        } else if (!this.intentTimer) {
          this.intentTimer = setTimeout(() => {
            this.intentTimer = null;
            if (this.pointerInsideBay && !this.dragLocked && this.ctx.getSurface() === 'capsule') {
              this.setTarget(1);
            }
          }, 36);
        }
      }
    } else if (overBay && (this.target === 1 || this.p > 0.25)) {
      this.pointerInsideBay = true;
      if (this.leaveTimer) {
        clearTimeout(this.leaveTimer);
        this.leaveTimer = null;
      }
    } else {
      this.pointerInsideBay = false;
      if (this.intentTimer) {
        clearTimeout(this.intentTimer);
        this.intentTimer = null;
      }
      if (this.target === 1 && !this.leaveTimer) {
        this.leaveTimer = setTimeout(() => {
          this.leaveTimer = null;
          if (!this.pointerInsideBay && !this.dragLocked && this.ctx.getPhase() !== 'PAUSED' && !this.isPermanentDock()) {
            this.setTarget(0);
          }
        }, 95);
      }
    }

    this.updateMagneticHighlight(overBay ? targetEl : null);
  }

  private onPointerLeave(): void {
    this.pointerInsideBay = false;
    this.hoveredBtn = null;
    this.hlTargetOp = 0;
    this.ctx.wakeLoop();

    if (this.intentTimer) {
      clearTimeout(this.intentTimer);
      this.intentTimer = null;
    }
    if (this.postDragTimer) {
      clearTimeout(this.postDragTimer);
      this.postDragTimer = null;
    }
    if (
      this.ctx.getSurface() !== 'capsule' ||
      this.dragLocked ||
      this.ctx.getPhase() === 'PAUSED' ||
      this.isPermanentDock()
    ) {
      return;
    }

    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null;
      if (
        !this.pointerInsideBay &&
        !this.dragLocked &&
        this.ctx.getPhase() !== 'PAUSED' &&
        !this.isPermanentDock()
      ) {
        this.setTarget(0);
      }
    }, 95);
  }

  private measureButtonInBay(
    btn: HTMLElement,
    bay: HTMLElement
  ): { x: number; y: number; w: number; h: number } {
    let x = 0;
    let y = 0;
    let cur: HTMLElement | null = btn;
    let reachedBay = false;
    while (cur && cur !== bay) {
      x += cur.offsetLeft;
      y += cur.offsetTop;
      const parent = cur.offsetParent as HTMLElement | null;
      if (parent === bay) {
        reachedBay = true;
        break;
      }
      cur = parent;
    }
    const w = btn.offsetWidth;
    const h = btn.offsetHeight;
    if (reachedBay && w > 0 && h > 0) {
      return { x, y, w, h };
    }
    const bayRect = bay.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    return {
      x: btnRect.left - bayRect.left,
      y: btnRect.top - bayRect.top,
      w: btnRect.width,
      h: btnRect.height
    };
  }

  private updateMagneticHighlight(targetEl: HTMLElement | null): void {
    if (!this.dom?.bay) return;
    const btn = targetEl?.closest<HTMLElement>('.cap-btn, .cap-plus') ?? null;
    const effP = this.isPermanentDock() ? 1 : this.p;
    if (!btn || (btn.classList.contains('cap-btn') && effP < 0.35)) {
      if (this.hoveredBtn) {
        this.hoveredBtn = null;
        this.hlTargetOp = 0;
        this.ctx.wakeLoop();
      }
      return;
    }

    if (btn !== this.hoveredBtn) {
      this.hoveredBtn = btn;
      const { x, y, w, h } = this.measureButtonInBay(btn, this.dom.bay);
      this.hlTargetX = x;
      this.hlTargetY = y;
      this.hlTargetW = w;
      this.hlTargetH = h;
      this.hlTargetOp = btn.classList.contains('is-open') ? 0 : 1;
      if (!this.hlInit || this.hlOp < 0.05) {
        this.hlX = this.hlTargetX;
        this.hlY = this.hlTargetY;
        this.hlW = this.hlTargetW;
        this.hlH = this.hlTargetH;
        this.hlVX = 0;
        this.hlVY = 0;
        this.hlVW = 0;
        this.hlVH = 0;
        this.hlInit = true;
      }
      this.ctx.wakeLoop();
    }
  }

  private marqueeHeld(): boolean {
    return this.dragLocked || !!this.winEl.dataset.resizeEdge ||
      (this.getArchetype() === 'compact' && this.p > 0.08) ||
      this.ctx.getPhase() === 'PAUSED';
  }

  private controlsMoving(): boolean {
    const pMoving = Math.abs(this.target - this.p) > 0.0008 || Math.abs(this.v) > 0.004;
    const hlMoving =
      Math.abs(this.hlTargetOp - this.hlOp) > 0.004 ||
      (this.hlOp > 0.01 &&
        (Math.abs(this.hlTargetX - this.hlX) > 0.15 ||
          Math.abs(this.hlTargetY - this.hlY) > 0.15 ||
          Math.abs(this.hlVX) > 0.4 ||
          Math.abs(this.hlVY) > 0.4));
    return pMoving || hlMoving;
  }

  public isAnimating(): boolean {
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) return false;
    return this.controlsMoving() || (this.mqCanLoop && !this.reducedMotion.matches &&
      (this.mqVel > 0.05 || !this.marqueeHeld()));
  }

  public step(dtMs: number): void {
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) return;

    const dtSec = Math.min(0.032, dtMs / 1000);
    const leftFaded = this.mqOffset > 2;
    const controlsMoving = this.controlsMoving();
    if (controlsMoving) this.stepControls(dtSec);
    this.stepMarquee(dtSec);
    if (controlsMoving || leftFaded !== (this.mqOffset > 2)) this.applyVisuals(this.p);
  }

  private stepControls(dtSec: number): void {
    const entering = this.target > this.p;
    const k = entering ? 335 : 435;
    const c = entering ? 28.5 : 35.5;
    const subSteps = 3;
    const h = dtSec / subSteps;

    for (let i = 0; i < subSteps; i++) {
      const force = (this.target - this.p) * k;
      const damp = -this.v * c;
      this.v += (force + damp) * h;
      this.p += this.v * h;
    }

    if (Math.abs(this.target - this.p) < 0.0008 && Math.abs(this.v) < 0.004) {
      this.p = this.target;
      this.v = 0;
    }

    const hk = 520;
    const hc = 38;
    for (let i = 0; i < subSteps; i++) {
      this.hlVX += ((this.hlTargetX - this.hlX) * hk - this.hlVX * hc) * h;
      this.hlX += this.hlVX * h;
      this.hlVY += ((this.hlTargetY - this.hlY) * hk - this.hlVY * hc) * h;
      this.hlY += this.hlVY * h;
      this.hlVW += ((this.hlTargetW - this.hlW) * hk - this.hlVW * hc) * h;
      this.hlW += this.hlVW * h;
      this.hlVH += ((this.hlTargetH - this.hlH) * hk - this.hlVH * hc) * h;
      this.hlH += this.hlVH * h;
      this.hlVOp += ((this.hlTargetOp - this.hlOp) * 420 - this.hlVOp * 34) * h;
      this.hlOp += this.hlVOp * h;
    }
    this.hlOp = clamp01(this.hlOp);
  }

  private stepMarquee(dtSec: number): void {
    // Seamless one-way circular marquee loop (smooth hover/resize deceleration, zero rewind!)
    if (this.mqCanLoop && this.mqCycleW > 0 && !this.reducedMotion.matches && this.dom?.loopTrack) {
      const shouldPause = this.marqueeHeld();
      let targetVel = 0;
      if (!shouldPause) {
        if (this.mqPauseTimer > 0) {
          this.mqPauseTimer -= dtSec;
        } else {
          targetVel = 28;
        }
      }
      this.mqVel += (targetVel - this.mqVel) * Math.min(1, dtSec * 8);
      if (this.mqVel > 0.05) {
        this.mqOffset += this.mqVel * dtSec;
        if (this.mqOffset >= this.mqCycleW) {
          this.mqOffset -= this.mqCycleW;
          this.mqPauseTimer = 1.6;
        }
        this.dom.loopTrack.style.transform = `translate3d(${-this.mqOffset.toFixed(2)}px, 0, 0)`;
      }
    }
  }

  public applyVisuals(rawP: number): void {
    if (!this.dom) this.cacheDom();
    const d = this.dom;
    if (!d || this.ctx.getSurface() !== 'capsule') return;

    const arch = this.getArchetype();
    const isPermanent = arch === 'wide' || arch === 'studio-card';
    const isStudio = arch === 'studio-card';
    const p = isPermanent ? 1 : clamp01(rawP);
    const n = d.btns.length;
    const baseTray = d.trayCollapsedW;
    const extraTrayPx = Math.max(0, d.trayFullW - baseTray);

    this.winEl.classList.toggle('is-hover-awake', p > 0.08 && !this.dragLocked);
    d.tools?.classList.toggle('is-interactive', p > 0.35 && !this.dragLocked);

    if (d.tray) {
      d.tray.style.opacity = isPermanent && !this.pointerInsideBay ? '0.84' : '1';
      if (isStudio) {
        d.tray.style.width = '';
      } else {
        d.tray.style.width = `${(baseTray + extraTrayPx * p).toFixed(2)}px`;
      }
    }
    if (d.spec) {
      d.spec.style.opacity = (p * 0.45).toFixed(3);
    }

    if (d.taskWrap) {
      const isMarquee = d.taskWrap.classList.contains('is-marquee');
      const isMulti = d.taskWrap.classList.contains('is-multi');
      const needsCompactMask = arch === 'compact' && p >= 0.004;
      if (needsCompactMask || isMarquee) {
        const fadeEnd = Math.max(12, d.cachedWrapW - (d.cachedOverlap + 10) * (arch === 'compact' ? p : 0));
        const solidEnd = Math.max(10, fadeEnd - 22);
        const mask = isMarquee
          ? `linear-gradient(to right, transparent 0px, #000 10px, #000 ${solidEnd.toFixed(1)}px, transparent ${fadeEnd.toFixed(1)}px)`
          : `linear-gradient(to right, #000 0px, #000 ${solidEnd.toFixed(1)}px, transparent ${fadeEnd.toFixed(1)}px)`;
        d.taskWrap.style.webkitMaskImage = mask;
        d.taskWrap.style.maskImage = mask;
      } else if (!isMulti && this.mqCanLoop) {
        const leftFade = this.mqOffset > 2 ? 'transparent 0px, #000 16px,' : '#000 0px,';
        const mask = `linear-gradient(to right, ${leftFade} #000 calc(100% - 22px), transparent 100%)`;
        d.taskWrap.style.webkitMaskImage = mask;
        d.taskWrap.style.maskImage = mask;
      } else {
        d.taskWrap.style.webkitMaskImage = '';
        d.taskWrap.style.maskImage = '';
      }
    }

    for (let i = 0; i < n; i++) {
      const btn = d.btns[i];
      if (!btn) continue;
      if (isStudio) {
        const maxOp = btn.classList.contains('is-locked') ? 0.38 : 1;
        btn.style.opacity = String(maxOp);
        btn.style.transform = '';
        continue;
      }
      const order = n - 1 - i;
      const start = 0.06 + order * 0.11;
      const t = easeOutCubic(mapRange(p, start, Math.min(1, start + 0.58)));
      const maxOp = btn.classList.contains('is-locked') ? 0.38 : 1;
      const tx = (1 - t) * (10 + order * 4);
      const sc = 0.86 + 0.14 * t;
      btn.style.opacity = (t * maxOp).toFixed(3);
      btn.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale(${sc.toFixed(3)})`;
    }

    if (d.sep) {
      if (isStudio) {
        d.sep.style.opacity = '0';
        d.sep.style.transform = '';
      } else {
        const sepT = mapRange(p, 0.22, 0.84);
        d.sep.style.opacity = sepT.toFixed(3);
        d.sep.style.transform = `scaleY(${(0.35 + 0.65 * sepT).toFixed(3)})`;
      }
    }

    if (d.hl) {
      const effOp = this.dragLocked ? 0 : this.hlOp;
      d.hl.style.top = '0';
      d.hl.style.opacity = effOp.toFixed(3);
      d.hl.style.width = `${this.hlW.toFixed(1)}px`;
      d.hl.style.height = `${this.hlH.toFixed(1)}px`;
      d.hl.style.transform = `translate3d(${this.hlX.toFixed(2)}px, ${this.hlY.toFixed(2)}px, 0)`;
    }
  }
}
