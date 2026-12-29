import type { AppSettings, ResizeEdge } from '../types/domain';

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

export function capsuleBorderRadius(height: number): number {
  return clamp(height * 0.327, 13, 28);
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
 * Computes harmonious, non-distorted CSS metrics for any custom capsule dimensions.
 * Guarantees exact DESIGN_SPEC pixel values at default (320x52 / 294x52),
 * keeps controls usable at minimum (220x40), and prevents overflow on tall-narrow ratios.
 */
export function computeCapsuleMetrics(
  rawWidth: number,
  rawHeight: number,
  showTime: boolean
): CapsuleMetrics {
  const width = clamp(rawWidth, CAPSULE_MIN_WIDTH, CAPSULE_MAX_WIDTH);
  const height = clamp(rawHeight, CAPSULE_MIN_HEIGHT, CAPSULE_MAX_HEIGHT);

  // Width budget prevents tall-narrow capsules (e.g. 220x120) from overflowing horizontally.
  const heightCapByWidth = 52 + Math.max(0, width - CAPSULE_MIN_WIDTH) * 0.45;
  const hEff = Math.min(height, heightCapByWidth);

  const radius = capsuleBorderRadius(height);
  const timeFsRaw = scaleAround(hEff, 40, 52, 120, 13.5, 16.5, 29.0);
  const timeFs = width < 250 ? Math.min(timeFsRaw, scaleAround(width, 220, 250, 320, 14.0, 15.5, 16.5)) : timeFsRaw;
  const taskFs = scaleAround(hEff, 40, 52, 120, 11.5, showTime ? 13.0 : 13.5, 21.5);
  const ledSize = scaleAround(hEff, 40, 52, 120, 5.5, 6.5, 11.0);

  const btnSizeRaw = scaleAround(hEff, 40, 52, 120, 24.5, 29.0, 44.0);
  const btnSize = Math.min(btnSizeRaw, height - 12);
  const toolBtnW = Math.max(24, btnSize - 1);
  const iconSize = scaleAround(hEff, 40, 52, 120, 13.0, 16.0, 24.5);
  const playIconSize = iconSize * 0.8125;

  const padL = scaleAround(width, 220, 320, 640, 10, showTime ? 15 : 16, 28);
  const padR = scaleAround(width, 220, 320, 640, 8, 10, 20);
  const gap = scaleAround(width, 220, 320, 640, 6, showTime ? 10 : 9, 16);
  const bayRight = scaleAround(width, 220, 320, 640, 6, 8, 14);

  const bayH = Math.min(height - 8, btnSize + 6);
  const bayPad = Math.max(2, (bayH - btnSize) / 2);
  const trayCollapsedW = btnSize + 4;
  const trayRadius = clamp(bayH * 0.3, 8, 15);
  const btnRadius = clamp(btnSize * 0.293, 6.5, 13);
  const sepH = Math.round(btnSize * 0.48);
  const sepMargin = scaleAround(width, 220, 320, 640, 2, 3, 5);
  const toolsGap = scaleAround(width, 220, 320, 640, 1.5, 2, 4);
  const taskMarginRight = Math.max(trayCollapsedW + 6, trayCollapsedW + bayRight - padR + 9);

  const filamentInset = Math.round(radius + 1);
  const filamentH = clamp(height * 0.048, 2.0, 3.5);

  return {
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

export function applyCapsuleMetrics(
  winEl: HTMLElement,
  width: number,
  height: number,
  showTime: boolean
): CapsuleMetrics {
  const m = computeCapsuleMetrics(width, height, showTime);
  const s = winEl.style;
  s.setProperty('--cap-w', `${m.width}px`);
  s.setProperty('--cap-h', `${m.height}px`);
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
  return m;
}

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
  const edgeThreshold = 3;
  const cornerThreshold = 9;

  const nearL = x <= edgeThreshold;
  const nearR = rect.width - x <= edgeThreshold;
  const nearT = y <= edgeThreshold;
  const nearB = rect.height - y <= edgeThreshold;

  const cornerL = x <= cornerThreshold;
  const cornerR = rect.width - x <= cornerThreshold;
  const cornerT = y <= cornerThreshold;
  const cornerB = rect.height - y <= cornerThreshold;

  if ((nearT && cornerL) || (nearL && cornerT)) return 'nw';
  if ((nearT && cornerR) || (nearR && cornerT)) return 'ne';
  if ((nearB && cornerL) || (nearL && cornerB)) return 'sw';
  if ((nearB && cornerR) || (nearR && cornerB)) return 'se';

  if (nearT) return 'n';
  if (nearB) return 's';
  if (nearL) return 'w';
  if (nearR) return 'e';
  return null;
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
