import { describe, expect, it } from 'vitest';
import { vernierSpeedGain, vernierVisualPosition } from '../src/motion/vernierDial';
import { FOCUS_MAX_LIMIT, FOCUS_MIN_LIMIT, clampFocusMin } from '../src/utils/format';

describe('VernierDial mechanical physics', () => {
  it('applies weighted precision gain at low speeds and caps sweep gain at high speeds', () => {
    expect(vernierSpeedGain(0)).toBeCloseTo(0.82, 5);
    expect(vernierSpeedGain(0.25)).toBeCloseTo(0.82, 5);
    expect(vernierSpeedGain(0.575)).toBeCloseTo(1.11, 2);
    expect(vernierSpeedGain(0.9)).toBeCloseTo(1.4, 5);
    expect(vernierSpeedGain(10)).toBeCloseTo(1.92, 5);
  });

  it('enforces asymptotic rubber-band physical end-stops at 25m and 90m', () => {
    const lowStop = vernierVisualPosition(FOCUS_MIN_LIMIT - 10, true);
    expect(lowStop).toBeLessThan(FOCUS_MIN_LIMIT);
    expect(lowStop).toBeGreaterThan(FOCUS_MIN_LIMIT - 1.15);

    const highStop = vernierVisualPosition(FOCUS_MAX_LIMIT + 10, true);
    expect(highStop).toBeGreaterThan(FOCUS_MAX_LIMIT);
    expect(highStop).toBeLessThan(FOCUS_MAX_LIMIT + 1.15);
  });

  it('produces exact zero detent offset on integer minutes and slight pull around half-steps', () => {
    expect(vernierVisualPosition(45, true)).toBeCloseTo(45, 6);
    expect(vernierVisualPosition(45.2, true)).toBeLessThan(45.2);
    expect(vernierVisualPosition(44.8, true)).toBeGreaterThan(44.8);
  });

  it('clamps focus minutes strictly into integer [25, 90]', () => {
    expect(clampFocusMin(10)).toBe(25);
    expect(clampFocusMin(25.4)).toBe(25);
    expect(clampFocusMin(45.6)).toBe(46);
    expect(clampFocusMin(120)).toBe(90);
    expect(clampFocusMin(Number.NaN)).toBe(25);
  });
});
