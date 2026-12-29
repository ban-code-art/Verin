import { describe, expect, it } from 'vitest';
import {
  CAPSULE_DEFAULT_HEIGHT,
  CAPSULE_DEFAULT_WIDTH,
  CAPSULE_DEFAULT_WIDTH_NO_TIME,
  CAPSULE_MAX_HEIGHT,
  CAPSULE_MAX_WIDTH,
  CAPSULE_MIN_HEIGHT,
  CAPSULE_MIN_WIDTH,
  computeCapsuleMetrics,
  cursorForResizeEdge,
  detectResizeEdge,
  getEffectiveCapsuleSize
} from '../src/motion/capsuleLayout';

describe('capsule adaptive layout metrics', () => {
  it('matches original DESIGN_SPEC values at default sizes', () => {
    const withTime = computeCapsuleMetrics(CAPSULE_DEFAULT_WIDTH, CAPSULE_DEFAULT_HEIGHT, true);
    expect(withTime.radius).toBeCloseTo(17, 1);
    expect(withTime.timeFs).toBeCloseTo(16.5, 1);
    expect(withTime.taskFs).toBeCloseTo(13, 1);
    expect(withTime.btnSize).toBeCloseTo(29, 1);
    expect(withTime.iconSize).toBeCloseTo(16, 1);
    expect(withTime.padL).toBeCloseTo(15, 1);
    expect(withTime.gap).toBeCloseTo(10, 1);
    expect(withTime.trayCollapsedW).toBeCloseTo(33, 1);

    const noTime = computeCapsuleMetrics(CAPSULE_DEFAULT_WIDTH_NO_TIME, CAPSULE_DEFAULT_HEIGHT, false);
    expect(noTime.taskFs).toBeCloseTo(13.5, 1);
    expect(noTime.height).toBe(52);
  });

  it('stays readable and within safe bounds at minimum, maximum, and extreme aspect ratios', () => {
    const cases: Array<[number, number, boolean]> = [
      [CAPSULE_MIN_WIDTH, CAPSULE_MIN_HEIGHT, true],
      [CAPSULE_MIN_WIDTH, CAPSULE_MIN_HEIGHT, false],
      [CAPSULE_MAX_WIDTH, CAPSULE_MAX_HEIGHT, true],
      [CAPSULE_MIN_WIDTH, CAPSULE_MAX_HEIGHT, true], // ultra tall-narrow
      [CAPSULE_MAX_WIDTH, CAPSULE_MIN_HEIGHT, true]  // ultra wide-short
    ];

    for (const [w, h, showTime] of cases) {
      const m = computeCapsuleMetrics(w, h, showTime);
      expect(m.timeFs).toBeGreaterThanOrEqual(13);
      expect(m.timeFs).toBeLessThanOrEqual(30);
      expect(m.taskFs).toBeGreaterThanOrEqual(11);
      expect(m.taskFs).toBeLessThanOrEqual(22);
      expect(m.iconSize).toBeGreaterThanOrEqual(12);
      expect(m.iconSize).toBeLessThanOrEqual(26);
      expect(m.btnSize).toBeGreaterThanOrEqual(24);
      expect(m.btnSize).toBeLessThanOrEqual(48);
      expect(m.btnSize).toBeLessThanOrEqual(h - 12);
      expect(m.bayH).toBeLessThanOrEqual(h - 8);
      expect(m.padL).toBeGreaterThanOrEqual(8);
      expect(m.padL).toBeLessThanOrEqual(32);
      expect(m.gap).toBeGreaterThanOrEqual(4);
      expect(m.gap).toBeLessThanOrEqual(18);
    }

    // Tall-narrow (220x120) must cap font/button sizes so horizontal layout does not overflow
    const tallNarrow = computeCapsuleMetrics(220, 120, true);
    expect(tallNarrow.timeFs).toBeLessThanOrEqual(16.5);
    expect(tallNarrow.btnSize).toBeLessThanOrEqual(30);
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

  it('detects all 8 resize edges and respects control safety zone', () => {
    const rect = { left: 100, top: 200, width: 320, height: 52 };
    expect(detectResizeEdge(102, 202, rect)).toBe('nw');
    expect(detectResizeEdge(418, 202, rect)).toBe('ne');
    expect(detectResizeEdge(102, 250, rect)).toBe('sw');
    expect(detectResizeEdge(418, 250, rect)).toBe('se');
    expect(detectResizeEdge(260, 202, rect)).toBe('n');
    expect(detectResizeEdge(260, 250, rect)).toBe('s');
    expect(detectResizeEdge(102, 226, rect)).toBe('w');
    expect(detectResizeEdge(418, 226, rect)).toBe('e');
    expect(detectResizeEdge(260, 226, rect)).toBeNull();
    expect(detectResizeEdge(260, 204, rect)).toBeNull();
    expect(detectResizeEdge(419, 226, rect, true)).toBeNull();

    // Slightly inside edge over an interactive button yields to button click
    expect(detectResizeEdge(415, 226, rect, true)).toBeNull();
    expect(cursorForResizeEdge('nw')).toBe('nwse-resize');
    expect(cursorForResizeEdge('ne')).toBe('nesw-resize');
    expect(cursorForResizeEdge('e')).toBe('ew-resize');
    expect(cursorForResizeEdge('s')).toBe('ns-resize');
  });
});
