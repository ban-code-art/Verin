import { describe, expect, it } from 'vitest';
import { getMorphProfile, interpolateRect, springProgress } from '../src/motion/morph';

describe('surface geometry in work-area coordinates', () => {
  it('preserves elapsed-time spring progress across a long frame gap', () => {
    expect(springProgress(0, 165, 24.5)).toBe(0);
    expect(springProgress(240, 165, 24.5)).toBeGreaterThan(.7);
    expect(springProgress(940, 165, 24.5)).toBeCloseTo(1, 3);
    expect(springProgress(580, 265, 31)).toBeCloseTo(1, 3);
    expect(springProgress(3000, 165, 24.5)).toBeCloseTo(1, 8);
  });

  it('provides short daily transitions and separate reminder profiles for standard <-> capsule and rest transitions', () => {
    const collapse = getMorphProfile('standard', 'capsule', false, false);
    const expand = getMorphProfile('capsule', 'standard', false, false);
    const toRest = getMorphProfile('capsule', 'rest', false, false);
    const fromRest = getMorphProfile('rest', 'capsule', false, false);

    expect(collapse.duration).toBeGreaterThanOrEqual(160);
    expect(collapse.duration).toBeLessThanOrEqual(240);
    expect(expand.duration).toBeGreaterThanOrEqual(200);
    expect(expand.duration).toBeLessThanOrEqual(300);
    expect(collapse.duration).toBeLessThan(expand.duration);
    expect(toRest.duration).toBe(940);
    expect(fromRest.duration).toBe(580);
  });
  it.each([1, 1.25, 1.5, 2])('keeps every spring frame inside a negative-origin monitor at %s scale', scale => {
    const work = { x: -1920/scale, y: -120/scale, w: 1920/scale, h: 1080/scale };
    const from = { x: work.x+work.w-320, y: work.y+work.h-52, w: 320, h: 52 };
    const to = { x: work.x+work.w-376, y: work.y+work.h-344, w: 376, h: 344 };
    for (const progress of [0, .15, .5, .9, 1, 1.015, 1.1]) {
      const r = interpolateRect(from, to, progress, work);
      expect(r.x).toBeGreaterThanOrEqual(work.x);
      expect(r.y).toBeGreaterThanOrEqual(work.y);
      expect(r.x+r.w).toBeLessThanOrEqual(work.x+work.w);
      expect(r.y+r.h).toBeLessThanOrEqual(work.y+work.h);
    }
    expect(interpolateRect(from, to, 0, work)).toEqual(from);
    expect(interpolateRect(from, to, 1, work)).toEqual(to);
  });

  it('clamps a surface that is larger than the available work area', () => {
    const work = { x: 20, y: 40, w: 250, h: 200 };
    const r = interpolateRect({ x: -200, y: -100, w: 320, h: 52 }, { x: 0, y: 0, w: 376, h: 344 }, 1, work);
    expect(r).toEqual({ ...work });
  });
});
