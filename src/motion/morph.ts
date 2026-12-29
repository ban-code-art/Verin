import type { BootstrapState, MorphCanvas, VisualRect, WindowSurface } from '../types/domain';
import {
  CIRCLE_CIRC,
  clamp01,
  easeOutCubic,
  esc,
  fmtClock,
  mapRange,
  prefersReducedMotion
} from '../utils/format';
import { capsuleBorderRadius, getEffectiveCapsuleSize } from './capsuleLayout';

interface MorphHooks {
  inTour: () => boolean;
  native: boolean | (() => boolean);
  prepare: (targetStandardHeight?: number) => Promise<MorphCanvas>;
  present: (id: number) => Promise<void>;
  reveal: (id: number, entering: boolean) => Promise<void>;
  commit: (id?: number) => Promise<void>;
  measureTargetStandardHeight: (state: BootstrapState) => number;
  renderTarget: (state: BootstrapState) => void;
  prepareGuide: () => void;
  progress: (fraction: number, position: number) => void;
  settled: (rendered?: BootstrapState) => void;
  error: (error: unknown) => void;
}

// The first callback runs before paint. Keep the bridge until a subsequent
// frame sees the new viewport; never stall a suspended or hidden WebView.
export function waitForViewport(rect: Pick<VisualRect, 'w' | 'h'>, timeoutMs = 180): Promise<void> {
  return new Promise(resolve => {
    let raf = 0;
    let ready = false;
    const finish = () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const check = () => {
      const matches = Math.abs(innerWidth - rect.w) <= 1 && Math.abs(innerHeight - rect.h) <= 1;
      if (matches && ready) return finish();
      ready = matches;
      raf = requestAnimationFrame(check);
    };
    raf = requestAnimationFrame(check);
  });
}

const interpolate = (a: number, b: number, p: number) => a + (b - a) * p;

/** Closed-form damped spring: dropped frames never stretch the transition duration. */
export function springProgress(elapsedMs: number, stiffness: number, damping: number): number {
  const t = Math.max(0, elapsedMs) / 1000;
  const decay = damping / 2;
  const disc = stiffness - decay * decay;
  if (disc <= 0) {
    return 1 - Math.exp(-decay * t) * (1 + decay * t);
  }
  const frequency = Math.sqrt(disc);
  return (
    1 -
    Math.exp(-decay * t) *
      (Math.cos(frequency * t) + (decay / frequency) * Math.sin(frequency * t))
  );
}

export function interpolateRect(
  a: VisualRect,
  b: VisualRect,
  progress: number,
  work: VisualRect
): VisualRect {
  const p = Math.max(0, Math.min(1.015, progress));
  const w = Math.min(work.w, Math.max(1, interpolate(a.w, b.w, p)));
  const h = Math.min(work.h, Math.max(1, interpolate(a.h, b.h, p)));
  return {
    w,
    h,
    x: Math.max(work.x, Math.min(work.x + work.w - w, interpolate(a.x, b.x, p))),
    y: Math.max(work.y, Math.min(work.y + work.h - h, interpolate(a.y, b.y, p)))
  };
}

function parseColor(color: string): [number, number, number] {
  const trimmed = color.trim();
  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  const hex = trimmed.replace(/^#/, '');
  if (hex.length === 3) {
    return [
      parseInt(hex[0]! + hex[0]!, 16),
      parseInt(hex[1]! + hex[1]!, 16),
      parseInt(hex[2]! + hex[2]!, 16)
    ];
  }
  const pairs = trimmed.match(/[\da-f]{2}/gi)?.map((x) => parseInt(x, 16));
  return [pairs?.[0] ?? 0, pairs?.[1] ?? 0, pairs?.[2] ?? 0];
}

function mixColor(a: string, b: string, p: number): string {
  const x = parseColor(a);
  const y = parseColor(b);
  const k = clamp01(p);
  return `rgb(${Math.round(interpolate(x[0], y[0], k))},${Math.round(interpolate(x[1], y[1], k))},${Math.round(interpolate(x[2], y[2], k))})`;
}

export interface MorphProfile {
  duration: number;
  stiffness: number;
  damping: number;
  holdRatio: number;
}

export function getMorphProfile(
  fromSurface: WindowSurface,
  toSurface: WindowSurface,
  fromHidden: boolean,
  returnHidden: boolean
): MorphProfile {
  if (toSurface === 'rest') {
    if (fromSurface === 'standard') {
      return { duration: 580, stiffness: 225, damping: 29.0, holdRatio: 0.04 };
    }
    return {
      duration: 940 + (fromHidden ? 160 : 0),
      stiffness: 165,
      damping: 24.5,
      holdRatio: fromHidden ? 0.16 : 0.07
    };
  }
  if (fromSurface === 'rest' && toSurface === 'capsule') {
    return {
      duration: returnHidden ? 680 : 580,
      stiffness: 265,
      damping: 31,
      holdRatio: 0
    };
  }
  if (fromSurface === 'standard' && toSurface === 'capsule') {
    return {
      duration: returnHidden ? 250 : 210,
      stiffness: 290,
      damping: 33.0,
      holdRatio: 0
    };
  }
  if (fromSurface === 'capsule' && toSurface === 'standard') {
    return {
      duration: 260,
      stiffness: 210,
      damping: 27.5,
      holdRatio: 0.03
    };
  }
  // rest -> standard
  return {
    duration: 560,
    stiffness: 230,
    damping: 29.5,
    holdRatio: 0.02
  };
}

/**
 * Unified single-canvas morph controller for ALL surface transitions:
 * Standard <-> Capsule, Capsule <-> Rest, and Standard <-> Rest.
 * - Zero getBoundingClientRect() inside rAF frames (all measurements cached once pre-flight).
 * - Preserves natural element aspect ratio (never stretches text/icons with whole-window scale).
 * - Supports safe interruption and prefers-reduced-motion degradation.
 */
export class SurfaceMorphController {
  public active = false;
  private frame: number | null = null;
  private generation = 0;
  private cleanup: (() => void) | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly win: HTMLElement,
    private readonly viewport: HTMLElement,
    private readonly hooks: MorphHooks
  ) {}

  private isNative(): boolean {
    return typeof this.hooks.native === 'function' ? this.hooks.native() : this.hooks.native;
  }

  async start(
    fromSurface: WindowSurface,
    target: BootstrapState,
    fromHidden: boolean
  ): Promise<void> {
    if (this.active) {
      await this.cancel();
    }
    this.active = true;
    const generation = ++this.generation;
    const toSurface = target.runtime.surface;
    const returnHidden = !target.runtime.capsuleVisible;

    if (fromHidden) fromSurface = 'capsule';

    // Capture source element rects & typography ONCE before mutating DOM.
    const sourceRect = this.win.getBoundingClientRect();
    const sourceClockEl = this.viewport.querySelector<HTMLElement>('[data-live-clock]');
    const sourceDotEl = this.viewport.querySelector<HTMLElement>('.status-led');
    const sourceTaskEl = this.viewport.querySelector<HTMLElement>(
      fromSurface === 'capsule' ? '.cap-task' : '.current-task-text'
    );

    const srcClockBox = sourceClockEl?.getBoundingClientRect();
    const srcDotBox = sourceDotEl?.getBoundingClientRect();
    const srcTaskBox = sourceTaskEl?.getBoundingClientRect();

    const srcClockStyle = sourceClockEl ? getComputedStyle(sourceClockEl) : null;
    const srcDotStyle = sourceDotEl ? getComputedStyle(sourceDotEl) : null;
    const srcTaskStyle = sourceTaskEl ? getComputedStyle(sourceTaskEl) : null;

    const srcClockFontSize = srcClockStyle ? parseFloat(srcClockStyle.fontSize) || 16.5 : 16.5;
    const srcClockColor = srcClockStyle?.color ?? '';
    const srcDotSize = srcDotBox ? Math.max(5.5, srcDotBox.width) : 6.5;
    const srcDotColor = srcDotStyle?.backgroundColor ?? '';
    const srcTaskColor = srcTaskStyle?.color ?? '';
    const srcTaskFontSize = srcTaskStyle ? parseFloat(srcTaskStyle.fontSize) || 13 : 13;

    const sourceClockLocal =
      srcClockBox && !fromHidden
        ? {
            x: srcClockBox.x - sourceRect.x + srcClockBox.width / 2,
            y: srcClockBox.y - sourceRect.y + srcClockBox.height / 2
          }
        : { x: 54, y: Math.max(20, sourceRect.height / 2) };
    const sourceDotLocal =
      srcDotBox && !fromHidden
        ? {
            x: srcDotBox.x - sourceRect.x + srcDotBox.width / 2,
            y: srcDotBox.y - sourceRect.y + srcDotBox.height / 2
          }
        : { x: 18, y: Math.max(20, sourceRect.height / 2) };
    const sourceTaskLocal =
      srcTaskBox && !fromHidden
        ? {
            x: srcTaskBox.x - sourceRect.x,
            y: srcTaskBox.y - sourceRect.y + srcTaskBox.height / 2,
            w: srcTaskBox.width
          }
        : null;
    const taskText = sourceTaskEl?.textContent?.trim() ?? '';

    const capSize = getEffectiveCapsuleSize(target.settings);
    const capRadius = capsuleBorderRadius(capSize.height);
    const fromRadius = fromSurface === 'capsule' ? capRadius : 22;
    const toRadius = toSurface === 'capsule' ? capRadius : 22;

    try {
      const targetStdHeight =
        toSurface === 'standard' ? this.hooks.measureTargetStandardHeight(target) : undefined;
      const plan = await this.hooks.prepare(targetStdHeight);
      if (generation !== this.generation) {
        await this.hooks.commit(plan.id);
        return;
      }

      const outgoing = !fromHidden ? this.viewport.querySelector<HTMLElement>('.page-screen') : null;
      this.hooks.renderTarget(target);
      this.win.classList.add('is-morphing');
      this.win.classList.remove('is-hidden-capsule');

      const screen = this.viewport.querySelector<HTMLElement>('.page-screen');
      const layer = document.getElementById('sharedLayer')!;
      const wash = document.getElementById('morphWash')!;
      const filament = document.getElementById('topFilamentFill')!;
      const topFilamentWrap = this.win.querySelector<HTMLElement>('.top-filament');

      const setGeometry = (rect: VisualRect) => {
        Object.assign(this.win.style, {
          position: this.isNative() ? 'absolute' : 'fixed',
          left: `${rect.x + plan.canvas.x}px`,
          top: `${rect.y + plan.canvas.y}px`,
          width: `${rect.w}px`,
          height: `${rect.h}px`
        });
      };

      // Lock target inner layout to final target width so text/buttons NEVER wrap or squish mid-morph!
      if (screen) {
        screen.style.width = `${plan.to.w}px`;
        if (toSurface === 'capsule') {
          screen.style.height = `${plan.to.h}px`;
        }
      }

      // Measure target element coordinates ONCE at final geometry before first animation frame.
      setGeometry(plan.to);
      const inTour = this.hooks.inTour();
      if (inTour) this.hooks.prepareGuide();
      const targetRect = this.win.getBoundingClientRect();
      const targetClockEl = this.viewport.querySelector<HTMLElement>('[data-live-clock]');
      const targetDotEl = this.viewport.querySelector<HTMLElement>('.status-led');
      const targetTaskEl = this.viewport.querySelector<HTMLElement>(
        toSurface === 'capsule' ? '.cap-task' : '.current-task-text'
      );

      const dstClockBox = targetClockEl?.getBoundingClientRect();
      const dstDotBox = targetDotEl?.getBoundingClientRect();
      const dstTaskBox = targetTaskEl?.getBoundingClientRect();
      const dstClockStyle = targetClockEl ? getComputedStyle(targetClockEl) : null;
      const dstDotStyle = targetDotEl ? getComputedStyle(targetDotEl) : null;

      const dstClockFontSize = dstClockStyle ? parseFloat(dstClockStyle.fontSize) || 48 : 48;
      const dstClockColor = dstClockStyle?.color ?? '';
      const dstDotSize = dstDotBox ? Math.max(5.5, dstDotBox.width) : 6.5;
      const dstDotColor = dstDotStyle?.backgroundColor ?? '';

      const dstClockLocal = dstClockBox
        ? {
            x: dstClockBox.x - targetRect.x + dstClockBox.width / 2,
            y: dstClockBox.y - targetRect.y + dstClockBox.height / 2
          }
        : { x: plan.to.w / 2, y: plan.to.h * 0.435 };
      const dstDotLocal = dstDotBox
        ? {
            x: dstDotBox.x - targetRect.x + dstDotBox.width / 2,
            y: dstDotBox.y - targetRect.y + dstDotBox.height / 2
          }
        : { x: 20, y: 26 };
      const dstTaskLocal = dstTaskBox
        ? { x: dstTaskBox.x - targetRect.x, y: dstTaskBox.y - targetRect.y + dstTaskBox.height / 2, w: dstTaskBox.width }
        : null;

      const dstTaskStyle = targetTaskEl ? getComputedStyle(targetTaskEl) : null;
      const dstTaskFontSize = parseFloat(dstTaskStyle?.fontSize ?? '') || srcTaskFontSize;
      const dstTaskColor = dstTaskStyle?.color ?? '';
      const showTime = target.settings.capsuleShowTime;
      const isRestTransition = toSurface === 'rest' || fromSurface === 'rest';
      const isExpandingToRest = toSurface === 'rest';
      const isStandardCapsulePair =
        (fromSurface === 'standard' && toSurface === 'capsule') ||
        (fromSurface === 'capsule' && toSurface === 'standard');

      const colors = getComputedStyle(this.win);
      const surfaceBg = colors.getPropertyValue('--bg-surface').trim();
      const isLong =
        target.runtime.state === 'LONG_BREAK' ||
        (target.runtime.state === 'BREAK_DONE' && target.runtime.lastBreakKind === 'long') ||
        target.runtime.lastBreakKind === 'long';
      const restBg = colors.getPropertyValue(isLong ? '--indigo-bg' : '--celadon-bg').trim();
      const focusAccent = colors
        .getPropertyValue(
          target.runtime.state === 'OVERLEARNING'
            ? '--amber'
            : '--focus-orange'
        )
        .trim();
      const restAccent = colors.getPropertyValue(isLong ? '--indigo' : '--celadon').trim();

      const fromBg = fromSurface === 'rest' ? restBg : surfaceBg;
      const toBg = toSurface === 'rest' ? restBg : surfaceBg;

      const remainder =
        target.runtime.state === 'IDLE'
          ? target.settings.focusMin * 60
          : target.runtime.state === 'BREAK_DONE'
            ? 0
            : Math.max(0, target.runtime.targetSec - target.runtime.confirmedSec);
      const clockText = fmtClock(remainder);

      // A paused capsule counts up, while the home clock shows remaining time.
      // Keep those two readings separate, and never duplicate the scrolling reminder.
      const sameClock = isStandardCapsulePair && showTime &&
        target.runtime.state !== 'IDLE' && target.runtime.state !== 'PAUSED';
      const moveHomeClock = sameClock && toSurface === 'standard' && sourceClockEl && targetClockEl;
      // Only carry a clock between views showing the same timer. A break
      // starts a different countdown and must not overwrite the outgoing one.
      const useClockGhost = sameClock && !moveHomeClock;
      const useLedGhost =
        (isStandardCapsulePair && !!srcDotBox && !!dstDotBox) ||
        (isRestTransition && !showTime);

      const clockGhostBaseFs = Math.max(srcClockFontSize, dstClockFontSize, 48);
      const clockGhostWeight = fromSurface === 'capsule' ? '500' : '300';
      const clockGhostHtml = useClockGhost
        ? `<div class="shared-clock-ghost" style="font-size:${clockGhostBaseFs}px;font-weight:${clockGhostWeight}">${clockText}</div>`
        : '';
      const ledGhostHtml = useLedGhost
        ? `<div class="shared-dot-ghost"></div>`
        : '';
      const taskGhostHtml =
        sourceTaskLocal && taskText && !sourceTaskEl?.hasAttribute('data-cap-marquee') &&
        (isExpandingToRest || isStandardCapsulePair)
          ? `<div class="shared-task-ghost" style="left:${sourceTaskLocal.x}px;top:${sourceTaskLocal.y}px;width:${Math.max(40, sourceTaskLocal.w)}px;font-size:${srcTaskFontSize}px">${esc(taskText)}</div>`
          : '';

      layer.innerHTML = clockGhostHtml + ledGhostHtml + taskGhostHtml;

      const clockGhost = layer.querySelector<HTMLElement>('.shared-clock-ghost');
      const dotGhost = layer.querySelector<HTMLElement>('.shared-dot-ghost');
      const taskGhost = layer.querySelector<HTMLElement>('.shared-task-ghost');

      // With time hidden the task title is the visual anchor. Keep one copy
      // visible across the entire transition, including the gap between screens.
      const carryTask = isStandardCapsulePair && taskGhost && dstTaskLocal && targetTaskEl &&
        taskText === targetTaskEl.textContent?.trim();
      if (carryTask) {
        targetTaskEl.style.visibility = 'hidden';
        taskGhost.style.transformOrigin = 'left center';
      }

      const parts = Array.from(this.viewport.querySelectorAll<HTMLElement>('[data-choreo]'));
      // Measure once in the destination layout. Task length can move the clock
      // onto another line, and the capsule width is user configurable.
      const revealAfter = new Map<HTMLElement, number>();
      if (isStandardCapsulePair && toSurface === 'standard') {
        const fraction = (extent: number, start: number, end: number) =>
          end > start ? clamp01((extent - start) / (end - start)) : 0;
        for (const part of parts) {
          const controls = part.querySelectorAll<HTMLElement>('button, input');
          const boxes = (controls.length ? Array.from(controls) : [part]).map(node => node.getBoundingClientRect());
          const right = Math.max(...boxes.map(box => box.right)) - targetRect.left;
          const bottom = Math.max(...boxes.map(box => box.bottom)) - targetRect.top;
          const required = Math.max(
            fraction(right, plan.from.w, plan.to.w),
            fraction(bottom, plan.from.h, plan.to.h)
          );
          // Invert the monotone smoothstep used for the outer bounds.
          revealAfter.set(part, 0.92 * (0.5 - Math.sin(Math.asin(1 - 2 * required) / 3)));
        }
      }
      const bar = this.viewport.querySelector<HTMLElement>('.cap-bar');
      const ring = this.viewport.querySelector<SVGCircleElement>('.rest-circle-progress');
      const track = this.viewport.querySelector<SVGCircleElement>('.rest-circle-track');

      const profile = getMorphProfile(fromSurface, toSurface, fromHidden, returnHidden);
      const { stiffness, damping, holdRatio } = profile;
      const duration = this.hooks.inTour() ? Math.min(profile.duration, 320) : profile.duration;

      // Keep the actual outgoing content until the first part of the spring has settled.
      if (outgoing) {
        outgoing.inert = true;
        outgoing.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        if ((clockGhost || moveHomeClock) && sourceClockEl) sourceClockEl.style.visibility = 'hidden';
        if (dotGhost && sourceDotEl) sourceDotEl.style.visibility = 'hidden';
        if (taskGhost && sourceTaskEl) sourceTaskEl.style.visibility = 'hidden';
        Object.assign(outgoing.style, {
          position: 'absolute', inset: '0 auto auto 0', width: sourceRect.width + 'px',
          height: sourceRect.height + 'px', pointerEvents: 'none', animation: 'none'
        });
        this.viewport.appendChild(outgoing);
      }

      // The WebView resize and IPC reply are independent. Clamp offsets in CSS
      // against the live viewport so the exact-sized HWND always starts at (0,0).
      const stageEndpoint = (r: VisualRect) => {
        setGeometry(r);
        if (!this.isNative()) return;
        this.win.style.left = `clamp(0px, 100vw - ${r.w}px, ${r.x}px)`;
        this.win.style.top = `clamp(0px, 100vh - ${r.h}px, ${r.y}px)`;
      };

      let elapsed = 0;
      let previous = performance.now();

      const clear = () => {
        outgoing?.remove();
        this.win.classList.remove('is-morphing');
        if (screen) {
          screen.style.width = '';
          screen.style.height = '';
        }
        for (const p of parts) {
          p.style.opacity = '';
          p.style.transform = '';
        }
        if (bar) {
          bar.style.opacity = '';
          bar.style.transform = '';
        }
        if (carryTask) targetTaskEl.style.visibility = '';
        if (targetClockEl) targetClockEl.style.opacity = '';
        if (targetDotEl) targetDotEl.style.opacity = '';
        if (ring) {
          ring.style.opacity = '';
          ring.style.strokeDashoffset = '';
        }
        if (track) track.style.opacity = '';
        if (topFilamentWrap) topFilamentWrap.style.opacity = '';
        layer.innerHTML = '';
        wash.style.opacity = '';
        wash.style.background = '';
        filament.style.background = '';
        filament.style.opacity = '';
        for (const key of [
          'width',
          'height',
          'background',
          'border-radius',
          'transform',
          'transform-origin',
          'opacity'
        ]) {
          this.win.style.removeProperty(key);
        }
        if (this.isNative()) {
          for (const key of ['position', 'left', 'top']) {
            this.win.style.removeProperty(key);
          }
        }
      };
      this.cleanup = clear;

      let finishing = false;
      const finish = async () => {
        if (finishing || generation !== this.generation) return;
        finishing = true;
        if (this.settleTimer) clearTimeout(this.settleTimer);
        this.settleTimer = null;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;

        stageEndpoint(plan.to);
        const resizing = this.isNative() && !returnHidden &&
          (plan.canvas.w !== plan.to.w || plan.canvas.h !== plan.to.h);
        // Let the last frame paint before the native bridge copies it. Keep the
        // viewport-relative offsets until WebView2 actually changes size.
        if (resizing && !prefersReducedMotion()) await waitForViewport(plan.canvas);
        if (generation !== this.generation) return;
        await this.hooks.commit(plan.id);
        if (resizing) await waitForViewport(plan.to);
        if (generation !== this.generation) return;
        clear();
        this.cleanup = null;
        this.active = false;
        this.hooks.settled(target);
        if (resizing) void this.hooks.reveal(plan.id, false).catch(this.hooks.error);
      };

      if (prefersReducedMotion()) {
        await finish();
        return;
      }

      const startClockColor = srcClockColor || (fromSurface === 'rest' ? restAccent : focusAccent);
      const endClockColor = dstClockColor || (toSurface === 'rest' ? restAccent : focusAccent);
      const startDotColor = srcDotColor || focusAccent;
      const endDotColor = dstDotColor || focusAccent;

      const draw = (dt: number) => {
        elapsed += dt;
        const t = clamp01(elapsed / duration);
        // A shared, monotone curve spreads the movement across the transition.
        // The old spring spent most of its time almost stationary at the end.
        const u = clamp01(t / 0.92);
        const position = isStandardCapsulePair || inTour ? u * u * (3 - 2 * u) : clamp01(springProgress(elapsed - duration * holdRatio, stiffness, damping)
          / springProgress(duration * (1 - holdRatio), stiffness, damping));
        const rect = interpolateRect(plan.from, plan.to, position, plan.work);
        setGeometry(rect);
        this.hooks.progress(t, position);

        const pos01 = position;
        const reveal = isStandardCapsulePair ? position : t;
        if (outgoing) outgoing.style.opacity = (1 - easeOutCubic(mapRange(t, 0, isStandardCapsulePair ? 0.36 : 0.24))).toFixed(3);
        this.win.style.borderRadius = `${interpolate(fromRadius, toRadius, pos01).toFixed(2)}px`;

        if (fromBg !== toBg) {
          const colorWave = (1 - Math.cos(mapRange(t, isExpandingToRest ? 0.1 : 0.18, isExpandingToRest ? 0.68 : 0.78) * Math.PI)) / 2;
          this.win.style.background = mixColor(fromBg, toBg, colorWave);
        } else {
          this.win.style.background = toBg;
        }

        const winOpacity = fromHidden
          ? easeOutCubic(mapRange(t, 0, 0.22))
          : returnHidden
            ? 1 - easeOutCubic(mapRange(t, 0.72, 1))
            : 1;
        this.win.style.opacity = winOpacity.toFixed(3);

        this.win.style.transformOrigin = `${clamp01(plan.from.x / Math.max(1, plan.work.w - plan.from.w)) * 100}% ${clamp01(plan.from.y / Math.max(1, plan.work.h - plan.from.h)) * 100}%`;
        this.win.style.transform = fromHidden
          ? `scale(${0.94 + 0.06 * easeOutCubic(mapRange(t, 0, 0.22))})`
          : !inTour && isExpandingToRest && t < 0.14
            ? `scale(${1 - Math.sin(mapRange(t, 0, 0.14) * Math.PI) * 0.012})`
            : '';

        // Keep the color wash exclusive to rest reminders.
        if (isRestTransition) {
          wash.style.opacity = (Math.sin(mapRange(t, 0.04, 0.56) * Math.PI) * 0.16).toFixed(3);
          wash.style.background = `radial-gradient(280px 180px at 50% 15%, ${restAccent}, transparent 75%)`;
          filament.style.background = mixColor(
            fromSurface === 'rest' ? restAccent : focusAccent,
            toSurface === 'rest' ? restAccent : focusAccent,
            easeOutCubic(mapRange(t, 0.04, 0.5))
          );
        }

        // Smooth top filament appearance/disappearance between capsule and standard
        if (topFilamentWrap && isStandardCapsulePair) {
          const wantFilament = toSurface === 'capsule' && target.settings.capsuleShowProgress;
          const hadFilament = fromSurface === 'capsule' && target.settings.capsuleShowProgress;
          if (wantFilament && !hadFilament) {
            topFilamentWrap.style.opacity = easeOutCubic(mapRange(t, 0.35, 0.85)).toFixed(3);
          } else if (hadFilament && !wantFilament) {
            topFilamentWrap.style.opacity = (1 - easeOutCubic(mapRange(t, 0.0, 0.42))).toFixed(3);
          }
        }

        // Shared clock ghost flight (interpolates position & scale cleanly without stretching container)
        if (moveHomeClock) {
          const remaining = 1 - position;
          const dx = (sourceClockLocal.x - dstClockLocal.x) * remaining;
          const dy = (sourceClockLocal.y - dstClockLocal.y) * remaining;
          const scale = interpolate(srcClockFontSize / dstClockFontSize, 1, position);
          targetClockEl.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
        } else if (clockGhost) {
          const flyEnd = isStandardCapsulePair ? 0.86 : isExpandingToRest ? 0.56 : 0.66;
          const fly = isStandardCapsulePair ? position : easeOutCubic(mapRange(t, 0.04, flyEnd));
          const sx = sourceClockLocal.x;
          const sy = sourceClockLocal.y;
          const ex = dstClockLocal.x;
          const ey = dstClockLocal.y;
          const arcLift = isStandardCapsulePair ? 0 : isExpandingToRest ? Math.sin(fly * Math.PI) * 8 : Math.sin(fly * Math.PI) * 3;
          clockGhost.style.left = `${interpolate(sx, ex, fly).toFixed(2)}px`;
          clockGhost.style.top = `${(interpolate(sy, ey, fly) - arcLift).toFixed(2)}px`;
          const startScale = srcClockFontSize / clockGhostBaseFs;
          const endScale = dstClockFontSize / clockGhostBaseFs;
          clockGhost.style.transform = `translate(-50%,-50%) scale(${interpolate(startScale, endScale, fly).toFixed(4)})`;
          clockGhost.style.color = mixColor(startClockColor, endClockColor, fly);
          const fadeOut = mapRange(t, flyEnd - 0.1, flyEnd + 0.12);
          clockGhost.style.opacity = (1 - fadeOut).toFixed(3);
          if (targetClockEl && isStandardCapsulePair) {
            targetClockEl.style.opacity = easeOutCubic(mapRange(t, flyEnd - 0.12, flyEnd + 0.14)).toFixed(3);
          }
        }

        // Shared status LED ghost flight
        if (dotGhost) {
          const flyEnd = isStandardCapsulePair ? 0.86 : isExpandingToRest ? 0.56 : 0.64;
          const fly = isStandardCapsulePair ? position : easeOutCubic(mapRange(t, 0.04, flyEnd));
          if (isRestTransition && !showTime) {
            const size = isExpandingToRest ? 7 + 46 * fly : 42 - 35 * fly;
            dotGhost.style.left = `${interpolate(sourceDotLocal.x, dstClockLocal.x, fly).toFixed(2)}px`;
            dotGhost.style.top = `${interpolate(sourceDotLocal.y, dstClockLocal.y, fly).toFixed(2)}px`;
            dotGhost.style.width = `${size.toFixed(2)}px`;
            dotGhost.style.height = `${size.toFixed(2)}px`;
            dotGhost.style.background = mixColor(
              isExpandingToRest ? focusAccent : restAccent,
              isExpandingToRest ? restAccent : focusAccent,
              fly
            );
          } else {
            const size = interpolate(srcDotSize, dstDotSize, fly);
            dotGhost.style.left = `${interpolate(sourceDotLocal.x, dstDotLocal.x, fly).toFixed(2)}px`;
            dotGhost.style.top = `${interpolate(sourceDotLocal.y, dstDotLocal.y, fly).toFixed(2)}px`;
            dotGhost.style.width = `${size.toFixed(2)}px`;
            dotGhost.style.height = `${size.toFixed(2)}px`;
            dotGhost.style.background = mixColor(startDotColor, endDotColor, fly);
          }
          dotGhost.style.transform = 'translate(-50%,-50%)';
          dotGhost.style.opacity = (1 - mapRange(t, flyEnd - 0.1, flyEnd + 0.1)).toFixed(3);
          if (targetDotEl && isStandardCapsulePair) {
            targetDotEl.style.opacity = easeOutCubic(mapRange(t, flyEnd - 0.12, flyEnd + 0.1)).toFixed(3);
          }
        }

        // Shared task title smooth exit / glide
        if (taskGhost && sourceTaskLocal) {
          if (!carryTask) taskGhost.style.marginTop = '-0.5lh';
          if (carryTask) {
            const scale = interpolate(1, dstTaskFontSize / srcTaskFontSize, position);
            const dx = (dstTaskLocal.x - sourceTaskLocal.x) * position;
            const dy = (dstTaskLocal.y - sourceTaskLocal.y) * position;
            taskGhost.style.width = (interpolate(sourceTaskLocal.w, dstTaskLocal.w, position) / scale) + 'px';
            taskGhost.style.transform = `translate3d(${dx}px, calc(${dy}px - 50%), 0) scale(${scale})`;
            taskGhost.style.color = mixColor(srcTaskColor, dstTaskColor, position);
          } else if (isExpandingToRest) {
            const exit = easeOutCubic(mapRange(t, 0, 0.28));
            taskGhost.style.opacity = (1 - exit).toFixed(3);
            taskGhost.style.transform = `translate(${(10 * exit).toFixed(2)}px,${(-6 * exit).toFixed(2)}px)`;
          } else if (dstTaskLocal) {
            const glide = position;
            const dx = (dstTaskLocal.x - sourceTaskLocal.x) * glide;
            const dy = (dstTaskLocal.y - sourceTaskLocal.y) * glide;
            taskGhost.style.transform = `translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px)`;
            taskGhost.style.opacity = (1 - easeOutCubic(mapRange(t, 0.01, 0.22))).toFixed(3);
          } else {
            taskGhost.style.opacity = (1 - easeOutCubic(mapRange(t, 0, 0.3))).toFixed(3);
          }
        }

        // Target surface staggered reveal
        if (toSurface === 'rest') {
          const ranges: Record<string, [number, number, number]> = {
            'rest-top': [0.34, 0.66, -7],
            'rest-clock': [showTime ? 0.44 : 0.36, 0.68, 0],
            'rest-copy': [0.5, 0.82, 9],
            'rest-badge': [0.56, 0.86, 8],
            'rest-actions': [0.62, 0.94, 10],
            'rest-tide': [0.36, 0.88, 36]
          };
          for (const part of parts) {
            const range = ranges[part.dataset.choreo ?? ''];
            if (!range) continue;
            const k = easeOutCubic(mapRange(t, range[0], range[1]));
            part.style.opacity = k.toFixed(3);
            part.style.transform = `translateY(${(range[2] * (1 - k)).toFixed(2)}px)`;
          }
          const rk = easeOutCubic(mapRange(t, 0.28, 0.8));
          if (track) track.style.opacity = (rk * 0.95).toFixed(3);
          if (ring) {
            ring.style.opacity = (0.42 * rk).toFixed(3);
            ring.style.strokeDashoffset = (CIRCLE_CIRC * (1 - rk)).toFixed(1);
          }
        } else if (toSurface === 'standard') {
          const ranges: Record<string, [number, number, number]> = {
            'home-top': [0.16, 0.48, -6],
            'home-task': [0.22, 0.54, -4],
            'home-clock': [useClockGhost ? 0.42 : 0.26, 0.66, 0],
            'home-vernier': [0.26, 0.62, 8],
            'home-actions': [0.34, 0.72, 9],
            'home-steps': [0.38, 0.76, 0],
            'home-today': [0.4, 0.78, 7],
            'home-nav': [0.44, 0.84, 8]
          };
          for (const part of parts) {
            const range = ranges[part.dataset.choreo ?? ''];
            if (!range || (part === targetClockEl && moveHomeClock)) continue;
            const fitsAt = revealAfter.get(part) ?? 0;
            const k = easeOutCubic(mapRange(reveal, range[0], range[1])) *
              easeOutCubic(mapRange(t, fitsAt, Math.min(1, fitsAt + 0.18)));
            part.style.opacity = k.toFixed(3);
            if (range[2] !== 0) {
              part.style.transform = `translateY(${(range[2] * (1 - k)).toFixed(2)}px)`;
            }
          }
        } else if (bar) {
          // Collapsing into capsule: fade & settle bar crisply into final dimensions
          const k = easeOutCubic(mapRange(reveal, 0.62, 1));
          bar.style.opacity = k.toFixed(3);
          bar.style.transform = '';
        }

        return elapsed >= duration;
      };

      draw(0);
      stageEndpoint(plan.from);
      await this.hooks.present(plan.id);
      if (this.isNative()) {
        if (plan.canvas.w !== plan.from.w || plan.canvas.h !== plan.from.h) {
          await waitForViewport(plan.canvas);
        }
        if (generation !== this.generation) return;
        await this.hooks.reveal(plan.id, true);
      }
      if (generation !== this.generation) return;
      previous = performance.now();

      const fail = (error: unknown) => {
        clear();
        this.cleanup = null;
        this.active = false;
        this.frame = null;
        void this.hooks
          .commit()
          .catch(this.hooks.error)
          .finally(() => this.hooks.settled());
        this.hooks.error(error);
      };

      const loop = () => {
        if (generation !== this.generation) return;
        const now = performance.now();
        const done = draw(now - previous);
        previous = now;
        if (done) {
          void finish().catch(fail);
        } else {
          this.frame = requestAnimationFrame(loop);
        }
      };

      this.frame = requestAnimationFrame(loop);
      this.settleTimer = setTimeout(() => {
        void finish().catch(fail);
      }, duration + 80);
    } catch (error) {
      if (generation !== this.generation) return;
      this.cleanup?.();
      this.cleanup = null;
      this.hooks.renderTarget(target);
      this.active = false;
      await this.hooks.commit().catch(this.hooks.error);
      this.hooks.settled();
      this.hooks.error(error);
    }
  }

  async cancel(): Promise<void> {
    ++this.generation;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = null;
    if (!this.active) return;
    this.active = false;
    this.cleanup?.();
    this.cleanup = null;
    this.win.classList.remove('is-morphing');
    for (const key of [
      'position',
      'left',
      'top',
      'width',
      'height',
      'background',
      'border-radius',
      'opacity',
      'transform',
      'transform-origin'
    ]) {
      this.win.style.removeProperty(key);
    }
    const layer = document.getElementById('sharedLayer');
    if (layer) layer.innerHTML = '';
    await this.hooks.commit().catch(this.hooks.error);
    this.hooks.settled();
  }
}
