import { describe, expect, it } from 'vitest';
import {
  computePopoverLayout,
  computeSpotlightRect,
  computeUnionRect
} from '../src/tour/positioning';
import { TourSandboxBackend } from '../src/tour/sandbox';
import { DEMO_TASK_CLEAR_ID, DEMO_TASK_CLEAR_NAME, TOUR_STEPS } from '../src/tour/steps';
import { createMockBackend } from '../src/ipc/mockBackend';

describe('Interactive Tour positioning math', () => {
  const vp = { w: 1280, h: 800 };
  const pop = { w: 332, h: 280 };

  it('places popover on the right side cleanly when space allows', () => {
    const win = { x: 200, y: 160, w: 376, h: 450 };
    const anchor = { x: 224, y: 260, w: 328, h: 64 };
    const layout = computePopoverLayout(anchor, win, pop, vp, 'right');

    expect(layout.side).toBe('right');
    expect(layout.arrowEdge).toBe('left');
    expect(layout.x).toBeGreaterThanOrEqual(win.x + win.w + 16);
    expect(layout.x + pop.w).toBeLessThanOrEqual(vp.w - 16);
    expect(layout.y).toBeGreaterThanOrEqual(16);
    expect(layout.y + pop.h).toBeLessThanOrEqual(vp.h - 16);
  });

  it('automatically flips to the left when window is near the right edge', () => {
    const win = { x: 880, y: 160, w: 376, h: 450 };
    const anchor = { x: 904, y: 260, w: 328, h: 64 };
    const layout = computePopoverLayout(anchor, win, pop, vp, 'right');

    expect(layout.side).toBe('left');
    expect(layout.arrowEdge).toBe('right');
    expect(layout.x + pop.w).toBeLessThanOrEqual(win.x - 16);
    expect(layout.x).toBeGreaterThanOrEqual(16);
  });

  it('flips above capsule when capsule sits at the bottom edge of the screen', () => {
    const win = { x: 480, y: 736, w: 320, h: 52 };
    const layout = computePopoverLayout(win, win, pop, vp, 'bottom');

    expect(layout.side).toBe('top');
    expect(layout.arrowEdge).toBe('bottom');
    expect(layout.y + pop.h).toBeLessThanOrEqual(win.y - 16);
    expect(layout.y).toBeGreaterThanOrEqual(16);
  });

  it('stays clamped inside viewport across all 4 corners and hidden window state', () => {
    const corners = [
      { x: 0, y: 0, w: 320, h: 52 },
      { x: 960, y: 0, w: 320, h: 52 },
      { x: 0, y: 748, w: 320, h: 52 },
      { x: 960, y: 748, w: 320, h: 52 }
    ];
    for (const c of corners) {
      const layout = computePopoverLayout(c, c, pop, vp, 'bottom');
      expect(layout.x).toBeGreaterThanOrEqual(16);
      expect(layout.y).toBeGreaterThanOrEqual(16);
      expect(layout.x + pop.w).toBeLessThanOrEqual(vp.w - 16);
      expect(layout.y + pop.h).toBeLessThanOrEqual(vp.h - 16);
    }

    const hiddenLayout = computePopoverLayout(null, null, pop, vp, 'bottom');
    expect(hiddenLayout.side).toBe('none');
    expect(hiddenLayout.arrowEdge).toBe('none');
    expect(hiddenLayout.x).toBeGreaterThanOrEqual(16);
    expect(hiddenLayout.y).toBeGreaterThanOrEqual(16);
  });

  it('computes union & spotlight rects clamped inside viewport', () => {
    const union = computeUnionRect([
      { x: 100, y: 50, w: 200, h: 30 },
      { x: 120, y: 110, w: 160, h: 56 }
    ]);
    expect(union).toEqual({ x: 100, y: 50, w: 200, h: 116 });
    const spot = computeSpotlightRect({ x: 2, y: 2, w: 120, h: 40 }, vp, 8);
    expect(spot.x).toBe(4);
    expect(spot.y).toBe(4);
  });
});

describe('TourSandboxBackend isolation & curriculum coverage', () => {
  it('keeps sandbox mutations strictly separate from the real backend snapshot', async () => {
    const real = createMockBackend();
    const realBefore = await real.getBootstrapState();
    let started = false;
    let addedLater = '';

    const sandbox = new TourSandboxBackend(realBefore, {
      onTick: () => {},
      onFocusStarted: () => {
        started = true;
      },
      onLaterAdded: (text) => {
        addedLater = text;
      }
    });

    const sbIpc = sandbox.asIpcClient();
    await sbIpc.selectCurrentTask(DEMO_TASK_CLEAR_ID);
    await sbIpc.updateSettings({ focusMin: 40 });
    await sbIpc.startFocus();
    await sbIpc.addLaterItem('稍后去还书');
    const sbSnap = await sbIpc.getBootstrapState();

    expect(started).toBe(true);
    expect(addedLater).toBe('稍后去还书');
    expect(sbSnap.settings.focusMin).toBe(40);
    expect(sbSnap.runtime.state).toBe('FOCUSING');
    expect(sbSnap.tasks.some((t) => t.name === DEMO_TASK_CLEAR_NAME)).toBe(true);
    expect(sbSnap.laterItems.length).toBe(1);

    // Real backend must remain 100% untouched.
    const realAfter = await real.getBootstrapState();
    expect(realAfter.settings.focusMin).toBe(realBefore.settings.focusMin);
    expect(realAfter.runtime.state).toBe('IDLE');
    expect(realAfter.tasks.length).toBe(realBefore.tasks.length);
    expect(realAfter.laterItems.length).toBe(realBefore.laterItems.length);
    expect(realAfter.sessions.length).toBe(realBefore.sessions.length);

    sandbox.destroy();
  });

  it('includes all 9 structured tour steps covering every mandatory teaching pillar', () => {
    expect(TOUR_STEPS.length).toBe(9);
    const ids = TOUR_STEPS.map((s) => s.id);
    expect(ids).toEqual([
      'intro-rhythm',
      'define-task',
      'vernier-dial',
      'start-focus',
      'single-focus',
      'capsule-control',
      'rest-horizon',
      'cycle-review',
      'tour-ready'
    ]);
  });
});
