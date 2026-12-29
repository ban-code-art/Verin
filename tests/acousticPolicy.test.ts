import { describe, expect, it } from 'vitest';
import { ACTION_SOUND_MAP, soundTierForAction } from '../src/audio/acoustic';

describe('3-tier acoustic feedback policy', () => {
  it('keeps pure navigation, open/close, and fold controls silent', () => {
    const silentActions = [
      'back',
      'goto',
      'to-standard',
      'to-capsule',
      'hide-window',
      'open-switcher',
      'toggle-slip',
      'new-task-page',
      'edit-task',
      'toggle-done-fold',
      'toggle-later-fold',
      'stats-load-more',
      'open-session',
      'open-data-dir'
    ];
    for (const act of silentActions) {
      expect(ACTION_SOUND_MAP[act]).toBe('silent');
      expect(soundTierForAction(act)).toBe('silent');
    }
  });

  it('assigns toggles, segmented controls, filters, and chart day picks to the light switch tier', () => {
    const switchActions = [
      'toggle-pin',
      'toggle-set',
      'set-strict',
      'set-theme',
      'stats-tab',
      'stats-trend-metric',
      'stats-filter',
      'stats-pick-day'
    ];
    for (const act of switchActions) {
      expect(ACTION_SOUND_MAP[act]).toBe('switch');
      expect(soundTierForAction(act)).toBe('switch');
    }
  });

  it('assigns timer lifecycle, CRUD, undo, and reset actions to commit or specialized custom feedback', () => {
    const commitActions = [
      'start-tour',
      'quick-complete-task',
      'undo-quick-complete',
      'reset-active-round',
      'warning-dismiss',
      'pick-current',
      'start-focus',
      'start-next-focus',
      'resume-focus',
      'finish-focus',
      'finish-overlearning',
      'abort-focus',
      'skip-break',
      'toggle-sub',
      'select-and-back',
      'toggle-task',
      'delete-task',
      'delete-task-and-back',
      'later-to-task',
      'later-remove',
      'delete-session',
      'undo-delete-session',
      'reset-pos',
      'reset-capsule-size'
    ];
    for (const act of commitActions) {
      expect(ACTION_SOUND_MAP[act]).toBe('commit');
      expect(soundTierForAction(act)).toBe('commit');
    }

    for (const act of ['pause-focus', 'adjust-focus', 'extend-break', 'set-sound-profile', 'preview-sound', 'set-num']) {
      expect(ACTION_SOUND_MAP[act]).toBe('custom');
    }

    expect(soundTierForAction('unknown-future-action')).toBe('silent');
  });
});
