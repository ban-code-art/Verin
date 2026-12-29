import { describe, expect, it } from 'vitest';
import {
  CAPSULE_DEFAULT_HEIGHT,
  CAPSULE_DEFAULT_WIDTH,
  CAPSULE_DEFAULT_WIDTH_NO_TIME,
  CAPSULE_MAX_HEIGHT,
  CAPSULE_MAX_WIDTH,
  CAPSULE_MIN_HEIGHT,
  CAPSULE_MIN_WIDTH,
  applyResizeAxisMagnet,
  computeCapsuleArchetype,
  computeCapsuleMetrics,
  computeCapsuleSafeLines,
  cursorForResizeEdge,
  detectResizeEdge,
  getEffectiveCapsuleSize
} from '../src/motion/capsuleLayout';

describe('capsule 5-archetype adaptive layout metrics', () => {
  it('matches original DESIGN_SPEC values at default sizes', () => {
    const withTime = computeCapsuleMetrics(CAPSULE_DEFAULT_WIDTH, CAPSULE_DEFAULT_HEIGHT, true);
    expect(withTime.archetype).toBe('compact');
    expect(withTime.safeLines).toBe(1);
    expect(withTime.radius).toBeCloseTo(17, 1);
    expect(withTime.timeFs).toBeCloseTo(16.5, 1);
    expect(withTime.taskFs).toBeCloseTo(13, 1);
    expect(withTime.btnSize).toBeCloseTo(29, 1);
    expect(withTime.iconSize).toBeCloseTo(16, 1);
    expect(withTime.padL).toBeCloseTo(15, 1);
    expect(withTime.gap).toBeCloseTo(10, 1);
    expect(withTime.trayCollapsedW).toBeCloseTo(33, 1);

    const noTime = computeCapsuleMetrics(CAPSULE_DEFAULT_WIDTH_NO_TIME, CAPSULE_DEFAULT_HEIGHT, false);
    expect(noTime.archetype).toBe('compact');
    expect(noTime.taskFs).toBeCloseTo(13.5, 1);
    expect(noTime.height).toBe(52);
  });

  it('routes every (width, height) into the 5 bespoke archetypes with integer safe lines', () => {
    expect(computeCapsuleArchetype(294, 52)).toBe('compact');
    expect(computeCapsuleArchetype(450, 52)).toBe('wide');
    expect(computeCapsuleArchetype(230, 96)).toBe('mini-card');
    expect(computeCapsuleArchetype(340, 94)).toBe('note-card');
    expect(computeCapsuleArchetype(470, 96)).toBe('studio-card');

    // Critical height boundaries never allow half-clipped lines
    expect(computeCapsuleSafeLines(290, 72, true)).toBe(1);
    expect(computeCapsuleSafeLines(290, 86, true)).toBe(2);
    expect(computeCapsuleSafeLines(230, 108, false)).toBe(3);
    expect(computeCapsuleSafeLines(470, 96, false)).toBe(3);
    expect(computeCapsuleSafeLines(470, 96, true)).toBe(2);
  });

  it('stays readable and restrained across extreme aspect ratios', () => {
    const cases: Array<[number, number, boolean]> = [
      [CAPSULE_MIN_WIDTH, CAPSULE_MIN_HEIGHT, true],
      [CAPSULE_MIN_WIDTH, CAPSULE_MIN_HEIGHT, false],
      [CAPSULE_MAX_WIDTH, CAPSULE_MAX_HEIGHT, true],
      [CAPSULE_MIN_WIDTH, CAPSULE_MAX_HEIGHT, true],
      [CAPSULE_MAX_WIDTH, CAPSULE_MIN_HEIGHT, true]
    ];

    for (const [w, h, showTime] of cases) {
      const m = computeCapsuleMetrics(w, h, showTime);
      expect(m.timeFs).toBeGreaterThanOrEqual(13);
      expect(m.timeFs).toBeLessThanOrEqual(22);
      expect(m.taskFs).toBeGreaterThanOrEqual(11.5);
      expect(m.taskFs).toBeLessThanOrEqual(15);
      expect(m.btnSize).toBeGreaterThanOrEqual(24);
      expect(m.btnSize).toBeLessThanOrEqual(32);
      expect(m.bayH).toBeLessThanOrEqual(h - 8);
    }
  });

  it('resolves custom vs default capsule sizes properly', () => {
    expect(
      getEffectiveCapsuleSize({
        capsuleWidth: 320,
        capsuleHeight: 52,
        capsuleCustomSize: false,
        capsuleShowTime: false
      })
    ).toEqual({ width: 294, height: 52 });

    expect(
      getEffectiveCapsuleSize({
        capsuleWidth: 460,
        capsuleHeight: 74,
        capsuleCustomSize: true,
        capsuleShowTime: false
      })
    ).toEqual({ width: 460, height: 74 });

    expect(
      getEffectiveCapsuleSize({
        capsuleWidth: 9999,
        capsuleHeight: 5,
        capsuleCustomSize: true,
        capsuleShowTime: true
      })
    ).toEqual({ width: CAPSULE_MAX_WIDTH, height: CAPSULE_MIN_HEIGHT });
  });

  it('exclusively detects the 4 arc-compensated corners, ignores straight edges, and applies axis magnet', () => {
    const rect = { left: 100, top: 200, width: 320, height: 52 };
    // 4 corners comfortably hit within 18px box
    expect(detectResizeEdge(106, 206, rect)).toBe('nw');
    expect(detectResizeEdge(414, 206, rect)).toBe('ne');
    expect(detectResizeEdge(106, 246, rect)).toBe('sw');
    expect(detectResizeEdge(414, 246, rect)).toBe('se');

    // Straight edges & center body are 100% pure drag-to-move (never resize!)
    expect(detectResizeEdge(260, 201, rect)).toBeNull();
    expect(detectResizeEdge(260, 251, rect)).toBeNull();
    expect(detectResizeEdge(101, 226, rect)).toBeNull();
    expect(detectResizeEdge(419, 226, rect)).toBeNull();
    expect(detectResizeEdge(260, 226, rect)).toBeNull();

    // Interactive buttons always take priority over corners
    expect(detectResizeEdge(414, 206, rect, true)).toBeNull();

    expect(cursorForResizeEdge('nw')).toBe('nwse-resize');
    expect(cursorForResizeEdge('ne')).toBe('nesw-resize');

    // Soft 22.5° axis magnet
    expect(applyResizeAxisMagnet(40, 6)).toEqual({ dx: 40, dy: 0, axis: 'horizontal' });
    expect(applyResizeAxisMagnet(5, 36)).toEqual({ dx: 0, dy: 36, axis: 'vertical' });
    expect(applyResizeAxisMagnet(30, 28)).toEqual({ dx: 30, dy: 28, axis: 'free' });
  });
});
