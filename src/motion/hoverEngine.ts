import type { PomodoroPhase, WindowSurface } from '../types/domain';
import { clamp01, easeOutCubic, mapRange, prefersReducedMotion } from '../utils/format';

interface CachedCapsuleDom {
  bar: HTMLElement;
  spec: HTMLElement | null;
  taskWrap: HTMLElement | null;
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
 * Production v1 Capsule Hover Engine (Locked Scheme: 墨匣抽屉 / dock).
 * - Zero layout reflow during 60/120fps spring frames (measures DOM once on mount).
 * - 58ms Hover Intent + <0.45 px/ms deceleration fast-path.
 * - 80ms leave grace & 240ms post-drag cooldown.
 * - Shared spring-gliding magnetic highlight pill across action buttons.
 */
export class CapsuleHoverEngine {
  public p = 0;
  private v = 0;
  private target = 0;

  private hlX = 0;
  private hlVX = 0;
  private hlTargetX = 0;
  private hlW = 29;
  private hlVW = 0;
  private hlTargetW = 29;
  private hlOp = 0;
  private hlVOp = 0;
  private hlTargetOp = 0;
  private hlInit = false;
  private hoveredBtn: HTMLElement | null = null;

  private pointerInside = false;
  private lastPtrX = -9999;
  private lastPtrY = -9999;
  private lastMoveX = 0;
  private lastMoveY = 0;
  private lastMovePerf = 0;
  private intentTimer: ReturnType<typeof setTimeout> | null = null;
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;
  private postDragTimer: ReturnType<typeof setTimeout> | null = null;
  public dragLocked = false;
  private postDragUntil = 0;

  private dom: CachedCapsuleDom | null = null;

  constructor(
    private readonly winEl: HTMLElement,
    private readonly viewportEl: HTMLElement,
    private readonly ctx: HoverContext
  ) {
    this.bindWindowEvents();
  }

  private bindWindowEvents(): void {
    window.addEventListener(
      'pointermove',
      (e) => {
        this.lastPtrX = e.clientX;
        this.lastPtrY = e.clientY;
      },
      { passive: true }
    );

    document.addEventListener('pointerleave', () => {
      this.lastPtrX = -9999;
      this.lastPtrY = -9999;
      if (this.pointerInside) this.onPointerLeave();
    });

    this.winEl.addEventListener('pointerenter', (e) => this.onPointerEnter(e));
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
      return;
    }
    const taskWrap = bar.querySelector<HTMLElement>('.cap-task-wrap');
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
  }

  public refreshLayout(): void {
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) return;
    this.cacheDom();
    this.hlInit = false;
    this.applyVisuals(this.p);
  }

  public syncAfterRender(enteringCapsule = false): void {
    this.cacheDom();
    this.hlInit = false;
    this.hoveredBtn = null;
    this.hlTargetOp = 0;
    this.hlOp = 0;

    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) {
      this.winEl.classList.remove('is-hover-awake');
      return;
    }

    // A morph reuses the window element, so a stationary cursor can miss pointerenter.
    if (!enteringCapsule && !this.dragLocked && performance.now() >= this.postDragUntil) {
      this.pointerInside = this.winEl.matches(':hover');
      this.target = this.pointerInside ? 1 : 0;
    }
    if (this.ctx.getPhase() === 'PAUSED') {
      this.target = 1;
      if (enteringCapsule) {
        this.p = 1;
        this.v = 0;
      }
    } else if (!this.pointerInside) {
      this.target = 0;
    }

    this.applyVisuals(this.p);
    this.ctx.wakeLoop();
  }

  public forceYield(): void {
    this.clearTimers();
    this.pointerInside = false;
    this.p = 0;
    this.v = 0;
    this.target = 0;
    this.hlOp = 0;
    this.hlTargetOp = 0;
    this.winEl.classList.remove('is-hover-awake');
  }

  public setTarget(nextTarget: number, instant = false): void {
    this.target = nextTarget;
    if (instant || prefersReducedMotion()) {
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
    this.hlTargetOp = 0;
    this.hoveredBtn = null;
    this.p = 0;
    this.v = 0;
    this.target = 0;
    this.winEl.classList.remove('is-hover-awake');
    this.applyVisuals(0);
  }

  public onDragEnd(): void {
    this.dragLocked = false;
    this.postDragUntil = performance.now() + 240;
    if (this.postDragTimer) clearTimeout(this.postDragTimer);
    this.postDragTimer = setTimeout(() => {
      this.postDragTimer = null;
      if (this.dragLocked || this.ctx.getSurface() !== 'capsule') return;
      const r = this.winEl.getBoundingClientRect();
      const inBounds =
        this.lastPtrX >= r.left &&
        this.lastPtrX <= r.right &&
        this.lastPtrY >= r.top &&
        this.lastPtrY <= r.bottom;
      const inside = inBounds && this.winEl.matches(':hover');
      this.pointerInside = inside;
      if (this.ctx.getPhase() !== 'PAUSED') {
        this.setTarget(inside ? 1 : 0);
      }
    }, 250);
  }

  private onPointerEnter(e: PointerEvent): void {
    this.lastPtrX = e.clientX;
    this.lastPtrY = e.clientY;
    this.lastMoveX = e.clientX;
    this.lastMoveY = e.clientY;
    this.lastMovePerf = performance.now();
    this.pointerInside = true;

    if (
      this.ctx.getSurface() !== 'capsule' ||
      !this.ctx.isHomeView() ||
      this.dragLocked ||
      performance.now() < this.postDragUntil
    ) {
      return;
    }

    if (this.leaveTimer) {
      clearTimeout(this.leaveTimer);
      this.leaveTimer = null;
    }

    if (this.p > 0.06) {
      this.clearTimers();
      this.setTarget(1);
      return;
    }

    this.clearTimers();
    this.intentTimer = setTimeout(() => {
      this.intentTimer = null;
      if (!this.pointerInside || this.dragLocked || this.ctx.getSurface() !== 'capsule') return;
      this.setTarget(1);
    }, 58);
  }

  private onPointerMove(e: PointerEvent): void {
    this.lastPtrX = e.clientX;
    this.lastPtrY = e.clientY;
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView() || this.dragLocked) return;
    if (!this.pointerInside && performance.now() >= this.postDragUntil) this.onPointerEnter(e);

    const now = performance.now();
    const dt = Math.max(1, now - this.lastMovePerf);
    const speed = Math.hypot(e.clientX - this.lastMoveX, e.clientY - this.lastMoveY) / dt;
    this.lastMoveX = e.clientX;
    this.lastMoveY = e.clientY;
    this.lastMovePerf = now;

    const r = this.winEl.getBoundingClientRect();
    const localX = Math.max(0, Math.min(r.width, e.clientX - r.left));
    this.winEl.style.setProperty('--cap-mx', `${localX.toFixed(1)}px`);

    if (this.intentTimer && speed < 0.45 && now >= this.postDragUntil) {
      clearTimeout(this.intentTimer);
      this.intentTimer = null;
      this.setTarget(1);
    }

    this.updateMagneticHighlight(e.target as HTMLElement | null);
  }

  private onPointerLeave(): void {
    this.pointerInside = false;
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
    if (this.ctx.getSurface() !== 'capsule' || this.dragLocked || this.ctx.getPhase() === 'PAUSED') {
      return;
    }

    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null;
      if (!this.pointerInside && !this.dragLocked && this.ctx.getPhase() !== 'PAUSED') {
        this.setTarget(0);
      }
    }, 80);
  }

  private measureButtonInBay(btn: HTMLElement, bay: HTMLElement): { x: number; w: number } {
    let x = 0;
    let cur: HTMLElement | null = btn;
    let reachedBay = false;
    while (cur && cur !== bay) {
      x += cur.offsetLeft;
      const parent = cur.offsetParent as HTMLElement | null;
      if (parent === bay) {
        reachedBay = true;
        break;
      }
      cur = parent;
    }
    const w = btn.offsetWidth;
    if (reachedBay && w > 0) {
      return { x, w };
    }
    const bayRect = bay.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    return { x: btnRect.left - bayRect.left, w: btnRect.width };
  }

  private updateMagneticHighlight(targetEl: HTMLElement | null): void {
    if (!this.dom?.bay) return;
    const btn = targetEl?.closest<HTMLElement>('.cap-btn, .cap-plus') ?? null;
    if (!btn || (btn.classList.contains('cap-btn') && this.p < 0.35)) {
      if (this.hoveredBtn) {
        this.hoveredBtn = null;
        this.hlTargetOp = 0;
        this.ctx.wakeLoop();
      }
      return;
    }

    if (btn !== this.hoveredBtn) {
      this.hoveredBtn = btn;
      const { x, w } = this.measureButtonInBay(btn, this.dom.bay);
      this.hlTargetX = x;
      this.hlTargetW = w;
      this.hlTargetOp = btn.classList.contains('is-open') ? 0 : 1;
      if (!this.hlInit || this.hlOp < 0.05) {
        this.hlX = this.hlTargetX;
        this.hlW = this.hlTargetW;
        this.hlVX = 0;
        this.hlVW = 0;
        this.hlInit = true;
      }
      this.ctx.wakeLoop();
    }
  }

  public isAnimating(): boolean {
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) return false;
    const pMoving = Math.abs(this.target - this.p) > 0.0008 || Math.abs(this.v) > 0.004;
    const hlMoving =
      Math.abs(this.hlTargetOp - this.hlOp) > 0.004 ||
      (this.hlOp > 0.01 &&
        (Math.abs(this.hlTargetX - this.hlX) > 0.15 || Math.abs(this.hlVX) > 0.4));
    return pMoving || hlMoving;
  }

  public step(dtMs: number): void {
    if (this.ctx.getSurface() !== 'capsule' || !this.ctx.isHomeView()) return;

    const dtSec = Math.min(0.032, dtMs / 1000);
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
      this.hlVW += ((this.hlTargetW - this.hlW) * hk - this.hlVW * hc) * h;
      this.hlW += this.hlVW * h;
      this.hlVOp += ((this.hlTargetOp - this.hlOp) * 420 - this.hlVOp * 34) * h;
      this.hlOp += this.hlVOp * h;
    }
    this.hlOp = clamp01(this.hlOp);

    this.applyVisuals(this.p);
  }

  public applyVisuals(rawP: number): void {
    if (!this.dom) this.cacheDom();
    const d = this.dom;
    if (!d || this.ctx.getSurface() !== 'capsule') return;

    const p = clamp01(rawP);
    const n = d.btns.length;
    const baseTray = d.trayCollapsedW;
    const extraTrayPx = Math.max(0, d.trayFullW - baseTray);

    this.winEl.classList.toggle('is-hover-awake', p > 0.08 && !this.dragLocked);
    d.tools?.classList.toggle('is-interactive', p > 0.35 && !this.dragLocked);

    if (d.tray) {
      d.tray.style.opacity = '1';
      d.tray.style.width = `${(baseTray + extraTrayPx * p).toFixed(2)}px`;
    }
    if (d.spec) {
      d.spec.style.opacity = (p * 0.45).toFixed(3);
    }

    if (d.taskWrap) {
      const isMarquee = d.taskWrap.classList.contains('is-marquee');
      if (p < 0.004 && !isMarquee) {
        d.taskWrap.style.webkitMaskImage = '';
        d.taskWrap.style.maskImage = '';
      } else {
        const fadeEnd = Math.max(12, d.cachedWrapW - (d.cachedOverlap + 10) * p);
        const solidEnd = Math.max(10, fadeEnd - 22);
        const mask = isMarquee
          ? `linear-gradient(to right, transparent 0px, #000 10px, #000 ${solidEnd.toFixed(1)}px, transparent ${fadeEnd.toFixed(1)}px)`
          : `linear-gradient(to right, #000 0px, #000 ${solidEnd.toFixed(1)}px, transparent ${fadeEnd.toFixed(1)}px)`;
        d.taskWrap.style.webkitMaskImage = mask;
        d.taskWrap.style.maskImage = mask;
      }
    }

    for (let i = 0; i < n; i++) {
      const btn = d.btns[i];
      if (!btn) continue;
      const order = n - 1 - i;
      const start = 0.06 + order * 0.11;
      const t = easeOutCubic(mapRange(p, start, Math.min(1, start + 0.58)));
      const tx = (1 - t) * (10 + order * 4);
      const sc = 0.86 + 0.14 * t;
      const maxOp = btn.classList.contains('is-locked') ? 0.38 : 1;
      btn.style.opacity = (t * maxOp).toFixed(3);
      btn.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale(${sc.toFixed(3)})`;
    }

    if (d.sep) {
      const sepT = mapRange(p, 0.22, 0.84);
      d.sep.style.opacity = sepT.toFixed(3);
      d.sep.style.transform = `scaleY(${(0.35 + 0.65 * sepT).toFixed(3)})`;
    }

    if (d.hl) {
      const effOp = this.dragLocked ? 0 : this.hlOp;
      d.hl.style.opacity = effOp.toFixed(3);
      d.hl.style.width = `${this.hlW.toFixed(1)}px`;
      d.hl.style.transform = `translate3d(${this.hlX.toFixed(2)}px, 0, 0)`;
    }
  }
}
