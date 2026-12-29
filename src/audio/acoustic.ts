import type { SoundProfile } from '../types/domain';

export interface AcousticConfig {
  enabled: boolean;
  volume: number;
  profile: SoundProfile;
}

/**
 * Unified 3-tier button sound policy (+ custom ceremony/detent sounds):
 * - silent: navigation, viewing, open/close/cancel, fold, surface expand/collapse
 * - switch: toggles, steppers, segmented tabs, filters, date/duration chips
 * - commit: Pomodoro lifecycle, task/later/session CRUD, undo, reset
 * - custom: specialized acoustic feedback (completion chime, detent tick, guarded checks)
 */
export type ActionSoundTier = 'silent' | 'switch' | 'commit' | 'custom';

export const ACTION_SOUND_MAP: Readonly<Record<string, ActionSoundTier>> = {
  // Layer 1 · 静默层（纯导航、查看、打开/关闭/折叠、显隐与收展）
  back: 'silent',
  goto: 'silent',
  'to-standard': 'silent',
  'to-capsule': 'silent',
  'hide-window': 'silent',
  'open-switcher': 'silent',
  'toggle-slip': 'silent',
  'new-task-page': 'silent',
  'edit-task': 'silent',
  'toggle-done-fold': 'silent',
  'toggle-later-fold': 'silent',
  'stats-load-more': 'silent',
  'open-session': 'silent',
  'open-data-dir': 'silent',
  'snap-focus-min': 'silent',
  'warning-resume': 'silent',

  // Layer 2 · 轻拨层（开关、步进器、分段标签、筛选、趋势柱点选）
  'toggle-pin': 'switch',
  'toggle-set': 'switch',
  'set-strict': 'switch',
  'set-theme': 'switch',
  'stats-tab': 'switch',
  'stats-trend-metric': 'switch',
  'stats-filter': 'switch',
  'stats-pick-day': 'switch',

  // Layer 3 · 落定层（计时流转、任务/闪念/记录的增删改勾、撤销与重置）
  'start-tour': 'commit',
  'quick-complete-task': 'commit',
  'undo-quick-complete': 'commit',
  'reset-active-round': 'commit',
  'warning-dismiss': 'commit',
  'pick-current': 'commit',
  'start-focus': 'commit',
  'start-next-focus': 'commit',
  'resume-focus': 'commit',
  'finish-focus': 'commit',
  'finish-overlearning': 'commit',
  'abort-focus': 'commit',
  'skip-break': 'commit',
  'toggle-sub': 'commit',
  'select-and-back': 'commit',
  'toggle-task': 'commit',
  'delete-task': 'commit',
  'delete-task-and-back': 'commit',
  'later-to-task': 'commit',
  'later-remove': 'commit',
  'delete-session': 'commit',
  'undo-delete-session': 'commit',
  'reset-pos': 'commit',
  'reset-capsule-size': 'commit',

  // Layer 4 · 专属音效或边界条件音（由各自处理分支决定）
  'pause-focus': 'custom',
  'adjust-focus': 'custom',
  'extend-break': 'custom',
  'set-sound-profile': 'custom',
  'preview-sound': 'custom',
  'set-num': 'custom'
};

export function soundTierForAction(act: string): ActionSoundTier {
  return ACTION_SOUND_MAP[act] ?? 'silent';
}

/**
 * Brand Web Audio Synthesizer (100% faithful to DESIGN_SPEC.md §6.3, zero external audio files).
 * Profiles: bell (铜磬), bamboo (竹叩), chord (晴磬) + tactile tap + horological detent tick.
 */
class AcousticEngine {
  private ctx: AudioContext | null = null;
  private warmed = false;
  private activePreviewMaster: GainNode | null = null;

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        // Optional sound must not interrupt pointer handlers or timer transitions.
        return null;
      }
    }
    return this.ctx;
  }

  /**
   * Pre-warms WebView2 WASAPI audio stream on first user gesture so the very first
   * 9ms vernier detent tick is never swallowed by AudioContext cold startup.
   */
  public unlock(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try { void ctx.resume().catch(() => {}); } catch { return; }
    }
    if (!this.warmed) {
      try {
        const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
        this.warmed = true;
      } catch {
        // ignore
      }
    }
  }

  private withContext(maxDelayMs: number, fn: (ctx: AudioContext) => void): void {
    const ctx = this.ensure();
    if (!ctx) return;
    if (ctx.state === 'running') {
      fn(ctx);
      return;
    }
    const queuedAt = performance.now();
    try {
      const p = ctx.resume();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (
            this.ctx &&
            this.ctx.state === 'running' &&
            performance.now() - queuedAt <= maxDelayMs
          ) {
            fn(this.ctx);
          }
        }).catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  public playCompletion(cfg: AcousticConfig, forcePreview = false): void {
    if (!forcePreview && !cfg.enabled) return;
    const vol = Math.max(0, Math.min(100, cfg.volume)) / 100;
    if (vol <= 0.001) return;

    this.withContext(500, (ctx) => {
      const now = ctx.currentTime + 0.012;
      if (forcePreview && this.activePreviewMaster) {
        try {
          this.activePreviewMaster.gain.cancelScheduledValues(now);
          this.activePreviewMaster.gain.setValueAtTime(
            Math.max(0.0001, this.activePreviewMaster.gain.value),
            now
          );
          this.activePreviewMaster.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
        } catch {
          // ignore
        }
        this.activePreviewMaster = null;
      }

      const master = ctx.createGain();
      master.gain.setValueAtTime(vol * vol * 0.55, now);
      master.connect(ctx.destination);
      if (forcePreview) this.activePreviewMaster = master;

      if (cfg.profile === 'bell') {
        // 「铜磬三响 · Atelier Bell ×3」
        const strikes = [
          { delay: 0.0, scale: 1.0 },
          { delay: 0.78, scale: 0.88 },
          { delay: 1.56, scale: 0.78 }
        ];
        const partials = [
          { f: 528.0, a: 0.42, d: 1.85 },
          { f: 530.2, a: 0.14, d: 1.55 },
          { f: 1056.0, a: 0.16, d: 0.95 },
          { f: 1584.5, a: 0.07, d: 0.55 }
        ];
        for (const st of strikes) {
          const baseT = now + st.delay;
          for (const p of partials) {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(p.f, baseT);
            g.gain.setValueAtTime(0.0001, baseT);
            g.gain.linearRampToValueAtTime(p.a * st.scale, baseT + 0.016);
            g.gain.exponentialRampToValueAtTime(0.0001, baseT + p.d);
            osc.connect(g).connect(master);
            osc.start(baseT);
            osc.stop(baseT + p.d + 0.05);
          }
        }
      } else if (cfg.profile === 'bamboo') {
        // 「竹叩三声 · Bamboo Tap ×3」
        const strikes = [
          { delay: 0.0, scale: 1.0 },
          { delay: 0.56, scale: 0.9 },
          { delay: 1.12, scale: 0.82 }
        ];
        for (const st of strikes) {
          [392.0, 523.25].forEach((freq, idx) => {
            const t = now + st.delay + idx * 0.13;
            const osc = ctx.createOscillator();
            const filter = ctx.createBiquadFilter();
            const g = ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, t);
            osc.frequency.exponentialRampToValueAtTime(freq * 0.992, t + 0.32);
            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(freq * 1.4, t);
            filter.Q.setValueAtTime(2.6, t);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(0.44 * st.scale, t + 0.008);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
            osc.connect(filter).connect(g).connect(master);
            osc.start(t);
            osc.stop(t + 0.54);
          });
        }
      } else {
        // 「晴磬三韵 · Celadon Chord ×3」
        const strikes = [
          { delay: 0.0, scale: 1.0 },
          { delay: 0.72, scale: 0.88 },
          { delay: 1.44, scale: 0.78 }
        ];
        for (const st of strikes) {
          [440.0, 659.25].forEach((freq, idx) => {
            const t = now + st.delay + idx * 0.085;
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime((idx === 0 ? 0.34 : 0.26) * st.scale, t + 0.025);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 1.55);
            osc.connect(g).connect(master);
            osc.start(t);
            osc.stop(t + 1.6);
          });
        }
      }
    });
  }

  public playTap(cfg: AcousticConfig): void {
    if (!cfg.enabled) return;
    const vol = (Math.max(0, Math.min(100, cfg.volume)) / 100) * 0.25;
    if (vol <= 0.005) return;

    this.withContext(180, (ctx) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(720, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.03);
      g.gain.setValueAtTime(vol * 0.25, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    });
  }

  /**
   * Soft horological micro-click for switches, toggles, tabs, filters, and steppers.
   * Shorter and lighter than `playTap` so frequent adjustments stay crisp without fatigue.
   */
  public playSwitch(cfg: AcousticConfig): void {
    if (!cfg.enabled) return;
    const vol = Math.max(0, Math.min(100, cfg.volume)) / 100;
    if (vol <= 0.005) return;

    this.withContext(180, (ctx) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1640, now);
      osc.frequency.exponentialRampToValueAtTime(720, now + 0.009);
      g.gain.setValueAtTime(vol * 0.068, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.012);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.015);
    });
  }

  public playDetentTick(cfg: AcousticConfig, isMajor5 = false, isEdgeStop = false): void {
    if (!cfg.enabled) return;
    const vol = Math.max(0, Math.min(100, cfg.volume)) / 100;
    if (vol <= 0.005) return;

    this.withContext(140, (ctx) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      if (isEdgeStop) {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(290, now);
        osc.frequency.exponentialRampToValueAtTime(115, now + 0.022);
        g.gain.setValueAtTime(vol * 0.14, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
        osc.connect(g).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.03);
        return;
      }

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isMajor5 ? 1480 : 1960, now);
      osc.frequency.exponentialRampToValueAtTime(
        isMajor5 ? 620 : 880,
        now + (isMajor5 ? 0.011 : 0.007)
      );
      g.gain.setValueAtTime(vol * (isMajor5 ? 0.095 : 0.055), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + (isMajor5 ? 0.014 : 0.009));
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.018);
    });
  }

  /**
   * 「醒木三叩」— 3 crisp, calm low-frequency wooden knocks (260ms cadence).
   * Unmistakably distinct from the bright harmonic completion chimes.
   */
  public playPauseKnock(cfg: AcousticConfig, forcePreview = false): void {
    if (!forcePreview && !cfg.enabled) return;
    const vol = Math.max(0, Math.min(100, cfg.volume)) / 100;
    if (vol <= 0.001) return;

    this.withContext(500, (ctx) => {
      const master = ctx.createGain();
      master.gain.setValueAtTime(vol * vol * 0.62, ctx.currentTime);
      master.connect(ctx.destination);

      const now = ctx.currentTime;
      const offsets = [0, 0.26, 0.52];
      const pitches = [242, 232, 218];

      offsets.forEach((delay, idx) => {
        const t = now + delay;
        const baseFreq = pitches[idx] ?? 230;

        const bodyOsc = ctx.createOscillator();
        const bodyFilter = ctx.createBiquadFilter();
        const bodyGain = ctx.createGain();
        bodyOsc.type = 'triangle';
        bodyOsc.frequency.setValueAtTime(baseFreq, t);
        bodyOsc.frequency.exponentialRampToValueAtTime(baseFreq * 0.68, t + 0.11);
        bodyFilter.type = 'bandpass';
        bodyFilter.frequency.setValueAtTime(baseFreq * 1.35, t);
        bodyFilter.Q.setValueAtTime(3.2, t);
        bodyGain.gain.setValueAtTime(0.0001, t);
        bodyGain.gain.linearRampToValueAtTime(0.56, t + 0.006);
        bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.145);
        bodyOsc.connect(bodyFilter).connect(bodyGain).connect(master);
        bodyOsc.start(t);
        bodyOsc.stop(t + 0.16);

        const clickOsc = ctx.createOscillator();
        const clickGain = ctx.createGain();
        clickOsc.type = 'sine';
        clickOsc.frequency.setValueAtTime(920, t);
        clickOsc.frequency.exponentialRampToValueAtTime(390, t + 0.018);
        clickGain.gain.setValueAtTime(0.0001, t);
        clickGain.gain.linearRampToValueAtTime(0.24, t + 0.002);
        clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.024);
        clickOsc.connect(clickGain).connect(master);
        clickOsc.start(t);
        clickOsc.stop(t + 0.03);
      });
    });
  }
}

export const Acoustic = new AcousticEngine();
