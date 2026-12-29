import { Acoustic } from '../audio/acoustic';
import {
  FOCUS_MAX_LIMIT,
  FOCUS_MIN_LIMIT,
  clampFocusMin,
  pad2,
  prefersReducedMotion
} from '../utils/format';

export const VERNIER_TICK_PX = 14;

/** Speed-adaptive mechanical damping curve (slow = 0.82 precision; fast = capped 1.92 sweep). */
export function vernierSpeedGain(pxPerMs: number): number {
  if (pxPerMs <= 0.25) return 0.82;
  if (pxPerMs <= 0.9) {
    const t = (pxPerMs - 0.25) / 0.65;
    return 0.82 + 0.58 * (t * t * (3 - 2 * t));
  }
  const extra = Math.min(1, (pxPerMs - 0.9) / 1.4);
  return 1.4 + 0.52 * extra;
}

/** Asymptotic rubber-band end-stops + subtle sinusoidal mechanical notch catch at integer minutes. */
export function vernierVisualPosition(raw: number, applyDetent = true): number {
  if (raw < FOCUS_MIN_LIMIT) {
    const excess = FOCUS_MIN_LIMIT - raw;
    return FOCUS_MIN_LIMIT - 1.15 * (1 - Math.exp(-excess / 2.4));
  }
  if (raw > FOCUS_MAX_LIMIT) {
    const excess = raw - FOCUS_MAX_LIMIT;
    return FOCUS_MAX_LIMIT + 1.15 * (1 - Math.exp(-excess / 2.4));
  }
  if (!applyDetent) return raw;
  const frac = raw - Math.round(raw);
  return raw - 0.13 * Math.sin(2 * Math.PI * frac);
}

interface DialDom {
  dial: HTMLElement;
  block: HTMLElement | null;
  tape: HTMLElement;
  hint: HTMLElement | null;
  clock: HTMLElement | null;
  minSpan: HTMLElement | null;
  ticks: HTMLElement[];
}

export interface VernierDialCallbacks {
  getFocusMin: () => number;
  isIdle: () => boolean;
  isStandardSurface: () => boolean;
  onLiveMinuteChange: (minute: number) => void;
  onSettledCommit: (minute: number) => void;
  onDetentTick: (isMajor5: boolean, isEdgeStop: boolean) => void;
  wakeLoop: () => void;
}

export class VernierDialController {
  public readonly TICK_PX = VERNIER_TICK_PX;
  public readonly MIN = FOCUS_MIN_LIMIT;
  public readonly MAX = FOCUS_MAX_LIMIT;

  public rawMin = FOCUS_MIN_LIMIT;
  public visualMin = FOCUS_MIN_LIMIT;
  public targetMin = FOCUS_MIN_LIMIT;
  public velMin = 0;
  public activeMin = FOCUS_MIN_LIMIT;

  public isDragging = false;
  public isSnapping = false;
  private pid: number | null = null;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastMovePerf = 0;
  private dragVelEMA = 0;
  private moved = false;
  private hitEdgeSide = 0;
  private prevHighlightMin = -1;
  private edgeHitTimer: ReturnType<typeof setTimeout> | null = null;
  private dom: DialDom | null = null;

  constructor(
    private readonly viewportEl: HTMLElement,
    private readonly cb: VernierDialCallbacks
  ) {}

  public mount(): void {
    const dial = document.getElementById('vernierDial');
    if (!dial) {
      this.dom = null;
      return;
    }
    const block = dial.closest<HTMLElement>('.vernier-block');
    const tape = dial.querySelector<HTMLElement>('.vernier-tape');
    if (!tape) {
      this.dom = null;
      return;
    }
    const hint = block?.querySelector<HTMLElement>('.vm-hint') ?? null;
    const clock = this.viewportEl.querySelector<HTMLElement>('.hero-clock');
    const minSpan = clock?.querySelector<HTMLElement>('.hc-min') ?? null;
    const ticks = Array.from(tape.querySelectorAll<HTMLElement>('.vd-tick'));

    this.dom = { dial, block, tape, hint, clock, minSpan, ticks };

    const cur = clampFocusMin(this.cb.getFocusMin());
    if (!this.isDragging && !this.isSnapping) {
      this.rawMin = cur;
      this.visualMin = cur;
      this.targetMin = cur;
      this.activeMin = cur;
      this.velMin = 0;
    }
    this.prevHighlightMin = -1;
    this.applyVisuals();

    dial.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    dial.addEventListener('pointermove', (e) => this.onPointerMove(e));
    dial.addEventListener('pointerup', (e) => this.onPointerUp(e));
    dial.addEventListener('pointercancel', (e) => this.onPointerUp(e));
    dial.addEventListener('lostpointercapture', (e) => this.onPointerUp(e));
    dial.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    dial.addEventListener('keydown', (e) => this.onKeyDown(e));
  }

  public flushPendingSnap(): number | null {
    if (!this.isSnapping) return null;
    this.isSnapping = false;
    this.visualMin = this.targetMin;
    this.rawMin = this.targetMin;
    this.velMin = 0;
    this.commitActiveMinute(this.targetMin, 0, false);
    return this.targetMin;
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || !this.cb.isIdle() || !this.dom) return;
    Acoustic.unlock();
    e.preventDefault();
    e.stopPropagation();

    this.isDragging = true;
    this.isSnapping = false;
    this.pid = e.pointerId;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.lastX = e.clientX;
    this.lastMovePerf = performance.now();
    this.dragVelEMA = 0;
    this.moved = false;
    this.velMin = 0;
    this.rawMin = this.visualMin;
    this.hitEdgeSide = 0;

    this.dom.dial.classList.add('is-dragging');
    this.dom.block?.classList.add('is-dragging');
    this.dom.clock?.classList.add('is-scrubbing');
    if (this.dom.hint) this.dom.hint.textContent = '左右拖动微调 · 松手吸附整分';

    try {
      this.dom.dial.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    this.dom.dial.focus({ preventScroll: true });
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.isDragging || e.pointerId !== this.pid || !this.dom) return;
    e.preventDefault();

    const now = performance.now();
    const dx = e.clientX - this.lastX;
    const dt = Math.max(4, Math.min(48, now - this.lastMovePerf));
    this.lastX = e.clientX;
    this.lastMovePerf = now;

    if (!this.moved && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) >= 4) {
      this.moved = true;
    }

    const pxPerMs = Math.abs(dx) / dt;
    const gain = vernierSpeedGain(pxPerMs);
    const deltaMin = (-dx * gain) / this.TICK_PX;
    this.rawMin = Math.max(this.MIN - 4.5, Math.min(this.MAX + 4.5, this.rawMin + deltaMin));

    const instVel = Math.max(-44, Math.min(44, (deltaMin / dt) * 1000));
    this.dragVelEMA = this.dragVelEMA * 0.55 + instVel * 0.45;
    this.visualMin = vernierVisualPosition(this.rawMin, true);

    const edgeSide =
      this.rawMin < this.MIN - 0.12 ? -1 : this.rawMin > this.MAX + 0.12 ? 1 : 0;
    if (edgeSide !== 0 && edgeSide !== this.hitEdgeSide) {
      this.cb.onDetentTick(false, true);
    }
    this.hitEdgeSide = edgeSide;
    this.dom.dial.classList.toggle('is-hit-min', edgeSide === -1);
    this.dom.dial.classList.toggle('is-hit-max', edgeSide === 1);
    this.dom.clock?.classList.toggle('is-at-limit', edgeSide !== 0);
    if (this.dom.hint) {
      if (edgeSide === -1) this.dom.hint.textContent = `已达最短专注 ${this.MIN} 分钟`;
      else if (edgeSide === 1) this.dom.hint.textContent = `已达最长专注 ${this.MAX} 分钟`;
      else this.dom.hint.textContent = `${this.activeMin} 分钟 · 拖动调节`;
    }

    const nextInt = clampFocusMin(Math.round(this.rawMin));
    if (nextInt !== this.activeMin) {
      this.commitActiveMinute(nextInt, nextInt > this.activeMin ? 1 : -1, true);
    }
    this.applyVisuals();
  }

  private onPointerUp(e: PointerEvent): void {
    if (!this.isDragging || e.pointerId !== this.pid || !this.dom) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      this.dom.dial.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const wasMoved = this.moved;
    const staleMs = performance.now() - this.lastMovePerf;
    const releaseVel = staleMs > 90 ? 0 : this.dragVelEMA;

    this.isDragging = false;
    this.pid = null;
    this.dom.dial.classList.remove('is-dragging', 'is-hit-min', 'is-hit-max');
    this.dom.block?.classList.remove('is-dragging');
    this.dom.clock?.classList.remove('is-scrubbing', 'is-at-limit');

    if (!wasMoved) {
      const rect = this.dom.dial.getBoundingClientRect();
      const offsetPx = e.clientX - (rect.left + rect.width / 2);
      const clickedMin = clampFocusMin(Math.round(this.visualMin + offsetPx / this.TICK_PX));
      this.snapTo(clickedMin, 0);
      return;
    }

    let projected = this.rawMin;
    if (this.rawMin >= this.MIN && this.rawMin <= this.MAX && Math.abs(releaseVel) > 3.2) {
      projected = this.rawMin + releaseVel / 11.5;
    }
    const snapTarget = clampFocusMin(Math.round(projected));
    this.snapTo(snapTarget, Math.max(-24, Math.min(24, releaseVel * 0.45)));
  }

  private onWheel(e: WheelEvent): void {
    if (!this.cb.isIdle() || this.isDragging) return;
    Acoustic.unlock();
    e.preventDefault();
    const step = e.deltaY < 0 || e.deltaX > 0 ? 1 : -1;
    const base = this.isSnapping ? this.targetMin : this.activeMin;
    const next = clampFocusMin(base + step);
    if (next === base) {
      this.cb.onDetentTick(false, true);
      if (this.dom) {
        const cls = next === this.MIN ? 'is-hit-min' : 'is-hit-max';
        this.dom.dial.classList.remove('is-hit-min', 'is-hit-max');
        this.dom.dial.classList.add(cls);
        if (this.edgeHitTimer) clearTimeout(this.edgeHitTimer);
        this.edgeHitTimer = setTimeout(() => {
          this.edgeHitTimer = null;
          if (this.dom?.dial.isConnected) {
            this.dom.dial.classList.remove('is-hit-min', 'is-hit-max');
          }
        }, 180);
      }
      return;
    }
    this.snapTo(next, step * 5);
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.cb.isIdle() || this.isDragging) return;
    let delta = 0;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = e.shiftKey ? 5 : 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = e.shiftKey ? -5 : -1;
    else if (e.key === 'Home') delta = this.MIN - this.activeMin;
    else if (e.key === 'End') delta = this.MAX - this.activeMin;
    if (!delta) return;
    e.preventDefault();
    const base = this.isSnapping ? this.targetMin : this.activeMin;
    const next = clampFocusMin(base + delta);
    if (next === base) {
      this.cb.onDetentTick(false, true);
      return;
    }
    this.snapTo(next, Math.sign(delta) * 4);
  }

  public snapTo(minute: number, initialVel = 0): void {
    const target = clampFocusMin(minute);
    this.targetMin = target;
    this.velMin = initialVel;
    if (prefersReducedMotion()) {
      this.rawMin = target;
      this.visualMin = target;
      this.velMin = 0;
      this.isSnapping = false;
      this.commitActiveMinute(target, 0, true);
      this.cb.onSettledCommit(target);
      this.applyVisuals();
      if (this.dom?.hint) this.dom.hint.textContent = '左右拖动刻度调节时长';
      return;
    }
    this.isSnapping = true;
    this.cb.wakeLoop();
  }

  private commitActiveMinute(nextInt: number, dir = 0, playSound = false): void {
    const clamped = clampFocusMin(nextInt);
    const prev = this.activeMin;
    this.activeMin = clamped;
    this.cb.onLiveMinuteChange(clamped);

    if (playSound && clamped !== prev) {
      this.cb.onDetentTick(clamped % 5 === 0, false);
    }

    if (this.dom?.minSpan) {
      this.dom.minSpan.textContent = pad2(clamped);
      if (dir !== 0) {
        const cls = dir > 0 ? 'nudge-up' : 'nudge-down';
        this.dom.minSpan.classList.remove('nudge-up', 'nudge-down');
        void this.dom.minSpan.offsetWidth;
        this.dom.minSpan.classList.add(cls);
      }
    }
    this.dom?.dial.setAttribute('aria-valuenow', String(clamped));
  }

  public isAnimating(): boolean {
    return (
      this.isSnapping &&
      !!this.dom &&
      this.cb.isIdle() &&
      this.cb.isStandardSurface()
    );
  }

  public step(dtMs: number): void {
    if (!this.isSnapping || !this.dom) {
      this.isSnapping = false;
      return;
    }
    const dtSec = Math.min(0.032, dtMs / 1000);
    const subSteps = 3;
    const h = dtSec / subSteps;
    const k = 390;
    const c = 36;
    for (let i = 0; i < subSteps; i++) {
      const force = (this.targetMin - this.visualMin) * k;
      const damp = -this.velMin * c;
      this.velMin += (force + damp) * h;
      this.visualMin += this.velMin * h;
    }
    this.rawMin = this.visualMin;

    const crossed = clampFocusMin(Math.round(this.visualMin));
    if (crossed !== this.activeMin) {
      this.commitActiveMinute(crossed, crossed > this.activeMin ? 1 : -1, true);
    }

    if (Math.abs(this.targetMin - this.visualMin) < 0.008 && Math.abs(this.velMin) < 0.04) {
      this.visualMin = this.targetMin;
      this.rawMin = this.targetMin;
      this.velMin = 0;
      this.isSnapping = false;
      this.commitActiveMinute(this.targetMin, 0, false);
      this.cb.onSettledCommit(this.targetMin);
      if (this.dom.hint) this.dom.hint.textContent = '左右拖动刻度调节时长';
    }
    this.applyVisuals();
  }

  public applyVisuals(): void {
    if (!this.dom) return;
    const { dial, tape, ticks } = this.dom;
    const halfW = (dial.clientWidth || 324) / 2;
    const offsetPx = halfW - (this.visualMin - this.MIN) * this.TICK_PX;
    tape.style.transform = `translate3d(${offsetPx.toFixed(2)}px, 0, 0)`;

    const curIdx = clampFocusMin(Math.round(this.visualMin)) - this.MIN;
    if (curIdx !== this.prevHighlightMin) {
      const touch = (center: number, add: boolean) => {
        if (center < 0) return;
        for (let d = -3; d <= 3; d++) {
          const idx = center + d;
          const tick = ticks[idx];
          if (!tick) continue;
          if (!add) {
            tick.classList.remove('is-active', 'is-near');
          } else if (d === 0) {
            tick.classList.add('is-active');
          } else {
            tick.classList.add('is-near');
          }
        }
      };
      touch(this.prevHighlightMin, false);
      touch(curIdx, true);
      this.prevHighlightMin = curIdx;
    }
  }
}
