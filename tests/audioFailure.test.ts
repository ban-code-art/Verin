import { expect, it, vi } from 'vitest';
import { Acoustic } from '../src/audio/acoustic';

it('keeps controls usable when the audio device cannot be opened', () => {
  vi.stubGlobal('window', {
    AudioContext: class {
      constructor() { throw new Error('audio unavailable'); }
    }
  });
  try {
    expect(() => Acoustic.unlock()).not.toThrow();
    expect(() => Acoustic.playCompletion({ enabled: true, volume: 70, profile: 'bell' })).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
