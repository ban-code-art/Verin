import type { AppSettings, CapsuleArchetype, ResizeEdge } from '../types/domain';
import { prefersReducedMotion } from '../utils/format';

export const CAPSULE_MIN_WIDTH = 220;
export const CAPSULE_DEFAULT_WIDTH = 320;
export const CAPSULE_DEFAULT_WIDTH_NO_TIME = 294;
export const CAPSULE_MAX_WIDTH = 640;

export const CAPSULE_MIN_HEIGHT = 40;
export const CAPSULE_DEFAULT_HEIGHT = 52;
export const CAPSULE_MAX_HEIGHT = 120;

export interface CapsuleSize {
  width: number;
  height: number;
}

export interface CapsuleMetrics {
  archetype: CapsuleArchetype;
  safeLines: number;
  width: number;
  height: number;
  radius: number;
  padL: number;
  padR: number;
  gap: number;
  ledSize: number;
  timeFs: number;
  taskFs: number;
  btnSize: number;
  toolBtnW: number;
  iconSize: number;
  playIconSize: number;
  bayRight: number;
  bayH: number;
  bayPad: number;
  trayCollapsedW: number;
  trayRadius: number;
  btnRadius: number;
  sepH: number;
  sepMargin: number;
  toolsGap: number;
  taskMarginRight: number;
  filamentInset: number;
  filamentH: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function scaleAround(
  val: number,
  inMin: number,
  inDef: number,
  inMax: number,
  outMin: number,
  outDef: number,
  outMax: number
): number {
  const clamped = clamp(val, inMin, inMax);
  if (clamped <= inDef) {
    const t = (clamped - inMin) / Math.max(1e-6, inDef - inMin);
    return outMin + t * (outDef - outMin);
  }
  const t = (clamped - inDef) / Math.max(1e-6, inMax - inDef);
  return outDef + t * (outMax - outDef);
}

/**
 * 5-Archetype 2D Capsule Morph Matrix covering every (220..640) × (40..120) size cleanly:
 * 1. compact     (H < 72, W < 390): classic single-row pill, "+" hover dock
 * 2. wide        (H < 72, W >= 390): wide single-row bar, permanent right dock (zero title overlap)
 * 3. mini-card   (H >= 72, W < 300): compact square card, top-row header-morph on "+" hover
 * 4. note-card   (H >= 72, 300 <= W < 440): editorial card, top-row coexisting clock + dock
 * 5. studio-card (H >= 72, W >= 440): wide studio card, right-side permanent 2x2 keypad island
 */
export function computeCapsuleArchetype(width: number, height: number): CapsuleArchetype {
  const w = clamp(width, CAPSULE_MIN_WIDTH, CAPSULE_MAX_WIDTH);
  const h = clamp(height, CAPSULE_MIN_HEIGHT, CAPSULE_MAX_HEIGHT);
  if (h < 72) {
    return w >= 390 ? 'wide' : 'compact';
  }
  if (w < 300) return 'mini-card';
  if (w < 440) return 'note-card';
  return 'studio-card';
}

/** Exact integer visible line count for zero half-clipped text at any height pixel. */
export function computeCapsuleSafeLines(
  width: number,
  height: number,
  showTimeOrPaused: boolean
): number {
  const arch = computeCapsuleArchetype(width, height);
  if (arch === 'compact' || arch === 'wide') return 1;
  if (arch === 'mini-card' || arch === 'note-card') {
    const availH = height - 46;
    return Math.round(clamp(Math.floor(availH / 19), 1, 3));
  }
  // studio-card
  const availH = height - (showTimeOrPaused ? 44 : 22);
  return Math.round(clamp(Math.floor(availH / 19), 1, 3));
}

export function capsuleBorderRadius(height: number): number {
  if (height >= 72) {
    return clamp(height * 0.2, 15, 20);
  }
  return clamp(height * 0.327, 13, 20);
}

export function getEffectiveCapsuleSize(
  settings: Pick<AppSettings, 'capsuleWidth' | 'capsuleHeight' | 'capsuleCustomSize' | 'capsuleShowTime'>
): CapsuleSize {
  if (settings.capsuleCustomSize) {
    return {
      width: Math.round(clamp(settings.capsuleWidth, CAPSULE_MIN_WIDTH, CAPSULE_MAX_WIDTH)),
      height: Math.round(clamp(settings.capsuleHeight, CAPSULE_MIN_HEIGHT, CAPSULE_MAX_HEIGHT))
    };
  }
  return {
    width: settings.capsuleShowTime ? CAPSULE_DEFAULT_WIDTH : CAPSULE_DEFAULT_WIDTH_NO_TIME,
    height: CAPSULE_DEFAULT_HEIGHT
  };
}

/**
 * Computes harmonious, non-distorted CSS metrics for all 5 capsule archetypes.
 * Preserves exact DESIGN_SPEC pixel values at default (320x52 / 294x52)
 * while preventing oversized single-line text bloat in tall cards.
 */
export function computeCapsuleMetrics(
  rawWidth: number,
  rawHeight: number,
  showTime: boolean
): CapsuleMetrics {
  const width = clamp(rawWidth, CAPSULE_MIN_WIDTH, CAPSULE_MAX_WIDTH);
  const height = clamp(rawHeight, CAPSULE_MIN_HEIGHT, CAPSULE_MAX_HEIGHT);
  const archetype = computeCapsuleArchetype(width, height);
  const safeLines = computeCapsuleSafeLines(width, height, showTime);
  const isCard = archetype === 'mini-card' || archetype === 'note-card' || archetype === 'studio-card';

  const radius = capsuleBorderRadius(height);

  // Restrained, proportional typography: cards keep crisp editorial text rather than giant bloated lines
  const hSingle = Math.min(height, 71);
  const timeFs = isCard
    ? clamp(16.5 + (height - 72) * 0.095, 16.5, 21.0)
    : width < 250
      ? Math.min(
          scaleAround(hSingle, 40, 52, 71, 14.0, 16.5, 17.6),
          scaleAround(width, 220, 250, 320, 14.0, 15.5, 16.5)
        )
      : scaleAround(hSingle, 40, 52, 71, 14.0, 16.5, 17.6);

  const taskFs = isCard
    ? 13.4
    : scaleAround(hSingle, 40, 52, 71, 11.8, showTime ? 13.0 : 13.5, 14.2);

  const ledSize = isCard ? 6.8 : scaleAround(hSingle, 40, 52, 71, 5.8, 6.5, 7.2);

  let btnSize: number;
  let toolBtnW: number;
  let iconSize: number;
  if (archetype === 'mini-card' || archetype === 'note-card') {
    btnSize = 24;
    toolBtnW = 24;
    iconSize = 14;
  } else if (archetype === 'studio-card') {
    btnSize = height >= 94 ? 28 : 25;
    toolBtnW = 32;
    iconSize = 14.5;
  } else {
    btnSize = Math.min(scaleAround(hSingle, 40, 52, 71, 24.5, 29.0, 31.0), height - 12);
    toolBtnW = Math.max(24, btnSize - 1);
    iconSize = scaleAround(hSingle, 40, 52, 71, 13.5, 16.0, 16.8);
  }
  const playIconSize = iconSize * 0.8125;

  const padL = scaleAround(width, 220, 320, 640, 11, showTime ? 15 : 16, 22);
  const padR = scaleAround(width, 220, 320, 640, 8, 10, 14);
  const gap = scaleAround(width, 220, 320, 640, 7, showTime ? 10 : 9, 13);
  const bayRight = scaleAround(width, 220, 320, 640, 6, 8, 12);

  const bayH =
    archetype === 'mini-card' || archetype === 'note-card'
      ? 28
      : archetype === 'studio-card'
        ? btnSize * 2 + 11
        : Math.min(height - 8, btnSize + 6);
  const bayPad = archetype === 'mini-card' || archetype === 'note-card' ? 2 : Math.max(2, (bayH - btnSize) / 2);
  const trayCollapsedW = btnSize + 4;
  const trayRadius = archetype === 'studio-card' ? 12 : clamp(bayH * 0.3, 8, 12);
  const btnRadius = archetype === 'mini-card' || archetype === 'note-card' ? 6 : clamp(btnSize * 0.293, 6.5, 9.5);
  const sepH = Math.round(btnSize * 0.48);
  const sepMargin = scaleAround(width, 220, 320, 640, 2, 3, 4);
  const toolsGap = scaleAround(width, 220, 320, 640, 1.5, 2, 3);
  const taskMarginRight =
    archetype === 'compact'
      ? Math.max(trayCollapsedW + 6, trayCollapsedW + bayRight - padR + 9)
      : 0;

  const filamentInset = Math.round(radius + 1);
  const filamentH = clamp(height * 0.045, 2.0, 2.8);

  return {
    archetype,
    safeLines,
    width,
    height,
    radius,
    padL,
    padR,
    gap,
    ledSize,
    timeFs,
    taskFs,
    btnSize,
    toolBtnW,
    iconSize,
    playIconSize,
    bayRight,
    bayH,
    bayPad,
    trayCollapsedW,
    trayRadius,
    btnRadius,
    sepH,
    sepMargin,
    toolsGap,
    taskMarginRight,
    filamentInset,
    filamentH
  };
}

const activeFlipAnims = new WeakMap<HTMLElement, Animation>();

function runFlipTransition(
  winEl: HTMLElement,
  beforeBoxes: Map<HTMLElement, { x: number; y: number }>
): void {
  if (prefersReducedMotion()) return;
  const winBox = winEl.getBoundingClientRect();
  for (const [el, prev] of beforeBoxes.entries()) {
    if (!el.isConnected) continue;
    const nextBox = el.getBoundingClientRect();
    if (nextBox.width < 1 || nextBox.height < 1) continue;
    const dx = prev.x - (nextBox.left - winBox.left);
    const dy = prev.y - (nextBox.top - winBox.top);
    if (Math.hypot(dx, dy) < 1.5 || Math.hypot(dx, dy) > 420) continue;

    activeFlipAnims.get(el)?.cancel();
    const anim = el.animate(
      [
        { transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' }
      ],
      {
        duration: 210,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
      }
    );
    activeFlipAnims.set(el, anim);
    anim.onfinish = () => {
      if (activeFlipAnims.get(el) === anim) activeFlipAnims.delete(el);
    };
  }
}

export function applyCapsuleMetrics(
  winEl: HTMLElement,
  width: number,
  height: number,
  showTime: boolean,
  animateFlip = false
): CapsuleMetrics {
  const m = computeCapsuleMetrics(width, height, showTime);
  const prevArch = winEl.dataset.capArch as CapsuleArchetype | undefined;
  const willSwitchArch = animateFlip && Boolean(prevArch && prevArch !== m.archetype) && !prefersReducedMotion();

  const beforeBoxes = new Map<HTMLElement, { x: number; y: number }>();
  if (willSwitchArch) {
    const winBox = winEl.getBoundingClientRect();
    const targets = winEl.querySelectorAll<HTMLElement>(
      '.cap-status-group, .cap-task-wrap, .cap-bay'
    );
    targets.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width >= 1 && r.height >= 1) {
        beforeBoxes.set(el, { x: r.left - winBox.left, y: r.top - winBox.top });
      }
    });
  }

  winEl.dataset.capArch = m.archetype;
  winEl.dataset.capLines = String(m.safeLines);

  const s = winEl.style;
  s.setProperty('--cap-w', `${m.width}px`);
  s.setProperty('--cap-h', `${m.height}px`);
  s.setProperty('--cap-lines', String(m.safeLines));
  s.setProperty('--cap-radius', `${m.radius.toFixed(2)}px`);
  s.setProperty('--cap-pad-l', `${m.padL.toFixed(2)}px`);
  s.setProperty('--cap-pad-r', `${m.padR.toFixed(2)}px`);
  s.setProperty('--cap-gap', `${m.gap.toFixed(2)}px`);
  s.setProperty('--cap-led', `${m.ledSize.toFixed(2)}px`);
  s.setProperty('--cap-time-fs', `${m.timeFs.toFixed(2)}px`);
  s.setProperty('--cap-task-fs', `${m.taskFs.toFixed(2)}px`);
  s.setProperty('--cap-btn-size', `${m.btnSize.toFixed(2)}px`);
  s.setProperty('--cap-tool-w', `${m.toolBtnW.toFixed(2)}px`);
  s.setProperty('--cap-icon-size', `${m.iconSize.toFixed(2)}px`);
  s.setProperty('--cap-play-icon-size', `${m.playIconSize.toFixed(2)}px`);
  s.setProperty('--cap-bay-right', `${m.bayRight.toFixed(2)}px`);
  s.setProperty('--cap-bay-h', `${m.bayH.toFixed(2)}px`);
  s.setProperty('--cap-bay-pad', `${m.bayPad.toFixed(2)}px`);
  s.setProperty('--cap-tray-w', `${m.trayCollapsedW.toFixed(2)}px`);
  s.setProperty('--cap-tray-r', `${m.trayRadius.toFixed(2)}px`);
  s.setProperty('--cap-btn-r', `${m.btnRadius.toFixed(2)}px`);
  s.setProperty('--cap-sep-h', `${m.sepH}px`);
  s.setProperty('--cap-sep-m', `${m.sepMargin.toFixed(2)}px`);
  s.setProperty('--cap-tools-gap', `${m.toolsGap.toFixed(2)}px`);
  s.setProperty('--cap-task-mr', `${m.taskMarginRight.toFixed(2)}px`);
  s.setProperty('--cap-filament-inset', `${m.filamentInset}px`);
  s.setProperty('--cap-filament-h', `${m.filamentH.toFixed(2)}px`);

  if (willSwitchArch && beforeBoxes.size > 0) {
    runFlipTransition(winEl, beforeBoxes);
  }
  return m;
}

/**
 * 4-Corner Arc-Compensated Hit Detection:
 * - Exclusively uses the 4 rounded corners (NW / NE / SW / SE), leaving all straight edges
 *   and center body 100% pure drag-to-move with zero accidental resizes.
 * - Compensates inward for transparent rounded corners (~14-16px comfortable grab band).
 * - Always yields to interactive buttons (`isOverInteractiveControl = true`).
 */
export function detectResizeEdge(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  isOverInteractiveControl = false
): ResizeEdge | null {
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
  if (isOverInteractiveControl) return null;

  const cornerBox = clamp(rect.height * 0.34, 18, 24);
  const nearL = x <= cornerBox;
  const nearR = rect.width - x <= cornerBox;
  const nearT = y <= cornerBox;
  const nearB = rect.height - y <= cornerBox;

  if (nearL && nearT) return 'nw';
  if (nearR && nearT) return 'ne';
  if (nearL && nearB) return 'sw';
  if (nearR && nearB) return 'se';
  return null;
}

/**
 * Soft 22.5° Axis-Intent Magnet for corner resizing:
 * Pulling mostly horizontally locks height (width-only); pulling mostly vertically
 * locks width (height-only); diagonal or >12px off-axis unlocks smooth 2D resizing.
 */
export function applyResizeAxisMagnet(
  dx: number,
  dy: number
): { dx: number; dy: number; axis: 'horizontal' | 'vertical' | 'free' } {
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (ady < 12 && adx >= ady * 2.4) {
    return { dx, dy: 0, axis: 'horizontal' };
  }
  if (adx < 12 && ady >= adx * 2.4) {
    return { dx: 0, dy, axis: 'vertical' };
  }
  return { dx, dy, axis: 'free' };
}

export function cursorForResizeEdge(edge: ResizeEdge | null): string {
  switch (edge) {
    case 'n':
    case 's':
      return 'ns-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    default:
      return '';
  }
}
