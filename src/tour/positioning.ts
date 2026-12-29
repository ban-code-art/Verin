import type { VisualRect } from '../types/domain';

export type PopoverSide = 'right' | 'left' | 'bottom' | 'top' | 'none';

export interface ViewportSize {
  w: number;
  h: number;
}

export interface PopoverLayout {
  x: number;
  y: number;
  side: PopoverSide;
  arrowEdge: PopoverSide;
  arrowOffset: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

export function computeUnionRect(rects: VisualRect[]): VisualRect | null {
  const valid = rects.filter((r) => r.w > 0 && r.h > 0);
  if (!valid.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of valid) {
    left = Math.min(left, r.x);
    top = Math.min(top, r.y);
    right = Math.max(right, r.x + r.w);
    bottom = Math.max(bottom, r.y + r.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function computeSpotlightRect(
  target: VisualRect,
  viewport: ViewportSize,
  pad = 8
): VisualRect {
  const x = clamp(target.x - pad, 4, Math.max(4, viewport.w - 8));
  const y = clamp(target.y - pad, 4, Math.max(4, viewport.h - 8));
  const right = clamp(target.x + target.w + pad, x + 12, viewport.w - 4);
  const bottom = clamp(target.y + target.h + pad, y + 12, viewport.h - 4);
  return { x, y, w: right - x, h: bottom - y };
}

function overlapArea(a: VisualRect, b: VisualRect): number {
  const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ox * oy;
}

/**
 * Computes an Arc-style coachmark popover placement that:
 * 1. Stays strictly inside viewport bounds with safe margin.
 * 2. Prefers floating outside `#floatWindow` so it never obscures interactive controls.
 * 3. Smoothly aligns and aims its directional pointer directly toward `anchorRect`.
 */
export function computePopoverLayout(
  anchor: VisualRect | null,
  windowRect: VisualRect | null,
  popSize: ViewportSize,
  viewport: ViewportSize,
  preferredSide: PopoverSide = 'right',
  margin = 16,
  gap = 16
): PopoverLayout {
  const maxX = Math.max(margin, viewport.w - popSize.w - margin);
  const maxY = Math.max(margin, viewport.h - popSize.h - margin);

  // When target/window is hidden (e.g., Hide & Summon demo step), place gracefully near center.
  if (!anchor || !windowRect || windowRect.w <= 0 || windowRect.h <= 0) {
    return {
      x: clamp((viewport.w - popSize.w) / 2, margin, maxX),
      y: clamp((viewport.h - popSize.h) / 2, margin, maxY),
      side: 'none',
      arrowEdge: 'none',
      arrowOffset: popSize.w / 2
    };
  }

  const anchorCx = anchor.x + anchor.w / 2;
  const anchorCy = anchor.y + anchor.h / 2;

  const axisOrders: Record<PopoverSide, PopoverSide[]> = {
    right: ['right', 'left', 'bottom', 'top'],
    left: ['left', 'right', 'bottom', 'top'],
    bottom: ['bottom', 'top', 'right', 'left'],
    top: ['top', 'bottom', 'right', 'left'],
    none: ['right', 'left', 'bottom', 'top']
  };
  const order: PopoverSide[] = axisOrders[preferredSide];

  type Candidate = {
    side: PopoverSide;
    rawX: number;
    rawY: number;
    x: number;
    y: number;
    fits: boolean;
    winOverlap: number;
    anchorOverlap: number;
  };

  const candidates: Candidate[] = order.map((side) => {
    let rawX = 0;
    let rawY = 0;
    if (side === 'right') {
      rawX = windowRect.x + windowRect.w + gap;
      rawY = clamp(anchorCy - popSize.h / 2, margin, maxY);
    } else if (side === 'left') {
      rawX = windowRect.x - popSize.w - gap;
      rawY = clamp(anchorCy - popSize.h / 2, margin, maxY);
    } else if (side === 'bottom') {
      rawX = clamp(anchorCx - popSize.w / 2, margin, maxX);
      rawY = windowRect.y + windowRect.h + gap;
    } else {
      rawX = clamp(anchorCx - popSize.w / 2, margin, maxX);
      rawY = windowRect.y - popSize.h - gap;
    }

    const x = clamp(rawX, margin, maxX);
    const y = clamp(rawY, margin, maxY);
    const fits =
      rawX >= margin - 0.5 &&
      rawX + popSize.w <= viewport.w - margin + 0.5 &&
      rawY >= margin - 0.5 &&
      rawY + popSize.h <= viewport.h - margin + 0.5;
    const popRect: VisualRect = { x, y, w: popSize.w, h: popSize.h };
    return {
      side,
      rawX,
      rawY,
      x,
      y,
      fits,
      winOverlap: overlapArea(popRect, windowRect),
      anchorOverlap: overlapArea(popRect, anchor)
    };
  });

  // 1st choice: completely inside viewport AND zero overlap with app window
  let chosen = candidates.find((c) => c.fits && c.winOverlap === 0);

  // 2nd choice: zero overlap with spotlighted anchor and smallest window overlap
  if (!chosen) {
    chosen = [...candidates].sort((a, b) => {
      if (a.anchorOverlap !== b.anchorOverlap) return a.anchorOverlap - b.anchorOverlap;
      return a.winOverlap - b.winOverlap;
    })[0]!;
  }

  let arrowEdge: PopoverSide = 'none';
  let arrowOffset = 28;
  if (chosen.winOverlap === 0) {
    if (chosen.side === 'right') {
      arrowEdge = 'left';
      arrowOffset = clamp(anchorCy - chosen.y, 26, Math.max(26, popSize.h - 26));
    } else if (chosen.side === 'left') {
      arrowEdge = 'right';
      arrowOffset = clamp(anchorCy - chosen.y, 26, Math.max(26, popSize.h - 26));
    } else if (chosen.side === 'bottom') {
      arrowEdge = 'top';
      arrowOffset = clamp(anchorCx - chosen.x, 28, Math.max(28, popSize.w - 28));
    } else if (chosen.side === 'top') {
      arrowEdge = 'bottom';
      arrowOffset = clamp(anchorCx - chosen.x, 28, Math.max(28, popSize.w - 28));
    }
  }

  return {
    x: Math.round(chosen.x),
    y: Math.round(chosen.y),
    side: chosen.side,
    arrowEdge,
    arrowOffset: Math.round(arrowOffset)
  };
}
