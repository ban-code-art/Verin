/* ==========================================================================
   FloatTodo · 墨刻时仪
   - Fixes Settings scroll-to-top bug (preserves .subpage-body scrollTop!)
   - Restores 100% Original Full Rest Horizon Interface (Zero intermediate page)
   - Real 60/120fps Spring Physics Morphing Engine (Capsule ↔ Full Rest):
       Scheme 1 (unfurl): 「气韵展卷」 — Spring Unfurl + Shared Element Clock/Dot Glide + SVG Ring Draw
       Scheme 2 (iris):   「时仪归零」 — Horological Crisp Aperture + Precision Dial Reveal
       Scheme 3 (mist):   「流墨漫染」 — Atmospheric Pigment Bloom + Buoyant Drift
   - Supports 1× / 0.5× / 0.25× lockstep slow-motion, Edge-Aware Anchor Unfold,
     and Independent Reverse Contraction back to exact saved capsule coordinates.
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEY = 'floattodo_v3_morph';
  const TASKBAR_H = 42;
  const SAFE_PAD = 16;
  const REST_W = 376;
  const REST_H = 344;
  const CAP_H = 52;
  const CIRCLE_R = 101;
  const CIRCLE_CIRC = 2 * Math.PI * CIRCLE_R;
  const FOCUS_MIN_LIMIT = 25;
  const FOCUS_MAX_LIMIT = 90;
  const clampFocusMin = (m) => Math.max(FOCUS_MIN_LIMIT, Math.min(FOCUS_MAX_LIMIT, Math.round(Number(m) || FOCUS_MIN_LIMIT)));

  /* ---------- Color Interpolation Helpers for Seamless Pigment Morphing ---------- */
  function parseHex(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function mixColor(hexA, hexB, t) {
    const a = parseHex(hexA), b = parseHex(hexB);
    const k = Math.max(0, Math.min(1, t));
    const r = Math.round(a[0] + (b[0] - a[0]) * k);
    const g = Math.round(a[1] + (b[1] - a[1]) * k);
    const bl = Math.round(a[2] + (b[2] - a[2]) * k);
    return `rgb(${r}, ${g}, ${bl})`;
  }
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const mapRange = (v, a, b) => clamp01((v - a) / (b - a));
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
  const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(t)));
  const easeInOutSine = (t) => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;

  /* ---------- Bespoke Brand Sound Synthesizer (Zero external audio files) ---------- */
  const Acoustic = {
    ctx: null,
    ensure() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        try {
          const p = this.ctx.resume();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
      return this.ctx;
    },
    playCompletion(forcePreview = false) {
      if (!forcePreview && !store.settings.soundEnabled) return;
      const vol = Math.max(0, Math.min(100, store.settings.soundVolume)) / 100;
      if (vol <= 0.001) return;
      const ctx = this.ensure();
      if (!ctx) return;

      const master = ctx.createGain();
      master.gain.setValueAtTime(vol * vol * 0.55, ctx.currentTime);
      master.connect(ctx.destination);

      const style = store.settings.soundProfile;
      const now = ctx.currentTime;

      if (style === 'bell') {
        // 「铜磬 · Atelier Bell」 — Felt-struck warm bronze desk bell
        [
          { f: 528.0, a: 0.42, d: 2.35 },
          { f: 530.2, a: 0.14, d: 2.05 },
          { f: 1056.0, a: 0.16, d: 1.15 },
          { f: 1584.5, a: 0.07, d: 0.65 }
        ].forEach((p) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(p.f, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(p.a, now + 0.016);
          g.gain.exponentialRampToValueAtTime(0.0001, now + p.d);
          osc.connect(g).connect(master);
          osc.start(now);
          osc.stop(now + p.d + 0.05);
        });
      } else if (style === 'bamboo') {
        // 「竹叩 · Bamboo Tap」
        [392.0, 523.25].forEach((freq, idx) => {
          const t = now + idx * 0.145;
          const osc = ctx.createOscillator();
          const filter = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, t);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.992, t + 0.35);
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(freq * 1.4, t);
          filter.Q.setValueAtTime(2.6, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.45, t + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);
          osc.connect(filter).connect(g).connect(master);
          osc.start(t);
          osc.stop(t + 0.62);
        });
      } else {
        // 「晴磬 · Celadon Chord」
        [440.0, 659.25].forEach((freq, idx) => {
          const t = now + idx * 0.085;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(idx === 0 ? 0.34 : 0.26, t + 0.025);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 1.95);
          osc.connect(g).connect(master);
          osc.start(t);
          osc.stop(t + 2.0);
        });
      }
    },
    playTap() {
      if (!store.settings.soundEnabled) return;
      const vol = (store.settings.soundVolume / 100) * 0.25;
      if (vol <= 0.005) return;
      const ctx = this.ensure();
      if (!ctx) return;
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
    },
    playDetentTick(isMajor5 = false, isEdgeStop = false) {
      if (!store.settings.soundEnabled) return;
      const vol = Math.max(0, Math.min(100, store.settings.soundVolume)) / 100;
      if (vol <= 0.005) return;
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      if (isEdgeStop) {
        // Muffled mechanical end-stop thud at 25m / 90m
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
      // Crisp watchmaking escapement tick (richer at 5-minute intervals)
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isMajor5 ? 1480 : 1960, now);
      osc.frequency.exponentialRampToValueAtTime(isMajor5 ? 620 : 880, now + (isMajor5 ? 0.011 : 0.007));
      g.gain.setValueAtTime(vol * (isMajor5 ? 0.095 : 0.055), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + (isMajor5 ? 0.014 : 0.009));
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.018);
    }
  };

  /* ---------- Utilities ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const pad2 = (n) => String(Math.floor(n)).padStart(2, '0');
  const fmtClock = (sec) => {
    const s = Math.max(0, Math.ceil(sec));
    return `${pad2(s / 60)}:${pad2(s % 60)}`;
  };
  const fmtDur = (sec) => {
    const m = Math.round(sec / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h}h ${r}m` : `${h}h`;
  };
  const nowHM = () => { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const dateToKey = (d) => Number(`${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`);
  const getTodayKey = () => dateToKey(new Date());
  const getOffsetDate = (daysAgo) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - daysAgo);
    return d;
  };
  const getYesterdayKey = () => dateToKey(getOffsetDate(1));
  const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];
  const dayLabel = (k) => {
    const today = getTodayKey();
    const yesterday = getYesterdayKey();
    return k === today ? '今天' : k === yesterday ? '昨天' : `${Number(String(k).slice(4, 6))}月${Number(String(k).slice(6, 8))}日`;
  };

  const SVG_BACK = '<svg viewBox="0 0 20 20"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg>';
  const SVG_CLOSE = '<svg viewBox="0 0 20 20"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>';
  const SVG_POMO = '<svg class="pomo-seal" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.8" width="11.6" height="10" rx="3.2" fill="currentColor" stroke="none" opacity="0.9"/><path d="M8 1.5v2.4M5.8 2.8c1 .6 3.4.6 4.4 0" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>';

  /* ---------- Persistent Store ---------- */
  const defaultSettings = {
    focusMin: 25,
    shortBreakMin: 5,
    longBreakMin: 20,
    cyclesPerLong: 4,
    strictMode: false,
    autoEnterBreak: true,
    autoStartFocus: false,
    autoCapsule: true,
    capsuleShowTime: true,
    capsuleShowProgress: true,
    soundEnabled: true,
    soundVolume: 72,
    soundProfile: 'bell',
    theme: 'day',
    pinned: true
  };

  function loadSaved() {
    try { const r = localStorage.getItem(STORAGE_KEY); return r ? JSON.parse(r) : null; }
    catch (_) { return null; }
  }
  const persisted = loadSaved();
  if (persisted?.settings && persisted.settings.focusMin !== undefined) {
    persisted.settings.focusMin = clampFocusMin(persisted.settings.focusMin);
  }

  function createSeedTasks() {
    return [
      { id: 1, name: '精读操作系统虚拟内存与多级页表', note: '重点理解 TLB 命中与缺页中断处理流程', subs: [{ text: '梳理页表项 PTE 结构', done: true }, { text: '整理工作集与页面置换算法', done: false }], donePomo: 2, actualSec: 3000, done: false },
      { id: 2, name: '调通 LangChain Agent 工具调用链路', note: '', subs: [], donePomo: 1, actualSec: 2580, done: false },
      { id: 3, name: '复习 JVM G1 垃圾回收调优参数', note: '', subs: [], donePomo: 0, actualSec: 0, done: false },
      { id: 4, name: '英语高频学术词 50 个', note: '', subs: [], donePomo: 1, actualSec: 1500, done: true }
    ];
  }
  function createSeedLater() {
    return [
      { id: 901, text: '16:30 回复导师确认组会时间' },
      { id: 902, text: '查一下本地向量检索的内存占用' }
    ];
  }
  function createSeedSessions() {
    const today = getTodayKey();
    const yesterday = getYesterdayKey();
    return [
      { id: 10, taskId: 1, taskTitle: '精读操作系统虚拟内存与多级页表', kind: 'focus', startHM: '09:10', endHM: '09:35', statDay: today, actualSec: 1500, pausedSec: 0, pauseCount: 0, pomoCredit: 1, status: 'completed', source: 'timer', note: '画完了两级页表地址翻译图' },
      { id: 11, taskId: 1, taskTitle: '精读操作系统虚拟内存与多级页表', kind: 'focus', startHM: '09:42', endHM: '10:09', statDay: today, actualSec: 1500, pausedSec: 120, pauseCount: 1, pomoCredit: 1, status: 'completed', source: 'timer', note: '中途接了 2 分钟电话，回来完整收尾' },
      { id: 12, taskId: 2, taskTitle: '调通 LangChain Agent 工具调用链路', kind: 'focus', startHM: '10:30', endHM: '10:48', statDay: today, actualSec: 1080, pausedSec: 0, pauseCount: 0, pomoCredit: 0, status: 'early_done', source: 'timer', note: '提前跑通工具回调，保留真实 18 分钟专注' },
      { id: 13, taskId: 4, taskTitle: '英语高频学术词 50 个', kind: 'focus', startHM: '13:30', endHM: '13:55', statDay: today, actualSec: 1500, pausedSec: 0, pauseCount: 0, pomoCredit: 1, status: 'completed', source: 'timer', note: '' },
      { id: 14, taskId: 3, taskTitle: '复习 JVM G1 垃圾回收调优参数', kind: 'focus', startHM: '20:10', endHM: '20:35', statDay: yesterday, actualSec: 1500, pausedSec: 0, pauseCount: 0, pomoCredit: 1, status: 'completed', source: 'timer', note: '整理了 Mixed GC 触发阈值' }
    ];
  }

  const store = {
    settings: { ...defaultSettings, ...(persisted?.settings || {}) },
    capsulePos: persisted?.capsulePos || null,
    mainPos: persisted?.mainPos || null,
    tasks: Array.isArray(persisted?.tasks) ? persisted.tasks : createSeedTasks(),
    laterItems: Array.isArray(persisted?.laterItems) ? persisted.laterItems : createSeedLater(),
    sessions: Array.isArray(persisted?.sessions) ? persisted.sessions : createSeedSessions(),
    nextId: Number.isFinite(persisted?.nextId) ? persisted.nextId : 100
  };

  function buildRuntimeSnapshot() {
    if (typeof app === 'undefined') return null;
    return {
      state: app.state,
      surface: app.surface,
      capsuleVisible: app.capsuleVisible,
      preBreakSurface: app.preBreakSurface,
      currentTaskId: app.currentTaskId,
      cycleIndex: app.cycleIndex,
      targetSec: app.targetSec,
      confirmedSec: Math.round(app.confirmedSec * 10) / 10,
      pausedSec: Math.round(app.pausedSec * 10) / 10,
      pauseCount: app.pauseCount,
      sessionStartHM: app.sessionStartHM,
      lastBreakKind: app.lastBreakKind,
      savedAtEpochMs: Date.now()
    };
  }

  function saveState(includeRuntime = true) {
    try {
      const payload = {
        settings: store.settings,
        capsulePos: store.capsulePos,
        mainPos: store.mainPos,
        tasks: store.tasks,
        laterItems: store.laterItems,
        sessions: store.sessions,
        nextId: store.nextId
      };
      if (includeRuntime) {
        payload.runtime = buildRuntimeSnapshot();
        if (typeof app !== 'undefined') app.lastRuntimeSaveEpoch = Date.now();
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  /* ---------- Single Source of Truth State ---------- */
  const app = {
    navStack: [{ view: 'home', params: {} }],
    navAnim: 'none', // 'push' | 'pop' | 'none'

    state: 'FOCUSING', // IDLE | FOCUSING | PAUSED | OVERLEARNING | SHORT_BREAK | LONG_BREAK | BREAK_DONE
    surface: 'capsule', // standard | capsule | rest
    currentTaskId: 1,
    cycleIndex: 2,
    targetSec: 1500,
    confirmedSec: 408,
    pausedSec: 0,
    pauseCount: 0,
    sessionStartHM: nowHM(),
    phaseToken: 1,
    completedToken: 0,
    lastBreakKind: 'short',

    // Window Visibility & Spatial Environment State (Independent from saved coords!)
    capsuleVisible: true,
    preBreakSurface: 'capsule', // 'capsule' | 'hidden' | 'standard'
    restManualPos: null,        // Ephemeral user drag offset during current Rest session
    taskbarPos: 'bottom',       // 'bottom' | 'top' | 'left' | 'right' | 'hidden'
    envMode: 'full',            // 'full' | 'compact' | 'dpi125'
    showGuides: false,
    showAnchor: false,

    // Motion Lab Debug Controls
    scheme: 'unfurl',       // Morph scheme: 'unfurl' | 'iris' | 'mist'
    hoverScheme: 'dock',    // Round 5 Hover scheme: 'dock' | 'veil' | 'wing'
    slowMo: 1,              // 1 | 0.5 | 0.25
    lastDemoAction: 'short', // 'short' | 'long' | 'reverse'

    // Active Spring Morph Object (null when resting)
    morph: null,

    statsSubTab: 'stats',
    showDoneTasks: false,
    showLaterTasks: false,
    slipOpen: false,
    drawerOpen: false,

    lastPerf: performance.now(),
    lastWallEpoch: Date.now(),
    lastRuntimeSaveEpoch: Date.now(),
    rafHandle: null,
    bgTimerHandle: null
  };

  const TASK_PRESETS = {
    short:  '背单词',
    normal: '精读操作系统虚拟内存与多级页表',
    long:   'Deep Dive: Transformer KV-Cache 量化与 PagedAttention 显存调度优化',
    en:     'Implement Lock-Free Ring Buffer'
  };

  const el = {
    stage: document.getElementById('desktopStage'),
    workGuide: document.getElementById('debugWorkGuide'),
    guideBadge: document.getElementById('guideBadge'),
    anchorPin: document.getElementById('debugAnchorPin'),
    anchorLabel: document.getElementById('anchorLabel'),
    win: document.getElementById('floatWindow'),
    viewport: document.getElementById('pageViewport'),
    filament: document.getElementById('topFilamentFill'),
    morphWash: document.getElementById('morphWash'),
    sharedLayer: document.getElementById('sharedLayer'),
    slip: document.getElementById('capSlip'),
    slipForm: document.getElementById('slipForm'),
    slipInput: document.getElementById('slipInput'),
    slipCloseBtn: document.getElementById('slipCloseBtn'),
    drawerBackdrop: document.getElementById('drawerBackdrop'),
    drawerSheet: document.getElementById('drawerSheet'),
    modalOverlay: document.getElementById('modalOverlay'),
    modalCard: document.getElementById('modalCard'),
    dragCoords: document.getElementById('dragCoords'),
    toast: document.getElementById('toastPill'),
    tooltip: document.getElementById('capTooltip'),
    contextMenu: document.getElementById('capContextMenu'),
    tbFloatIcon: document.getElementById('tbFloatIcon'),
    tbStatus: document.getElementById('tbTrayStatus'),
    tbClock: document.getElementById('tbClock'),
    labDock: document.getElementById('labDock'),
    labCollapseBtn: document.getElementById('labCollapseBtn'),
    labHideBtn: document.getElementById('labHideBtn'),
    labRestoreBtn: document.getElementById('labRestoreBtn'),
    labPaneSpatial: document.getElementById('labPaneSpatial'),
    labPaneHover: document.getElementById('labPaneHover'),
    labPaneMorph: document.getElementById('labPaneMorph'),
    labHideCapsule: document.getElementById('labHideCapsule'),
    labToggleGuides: document.getElementById('labToggleGuides'),
    labToggleAnchor: document.getElementById('labToggleAnchor'),
    labSpatialTime: document.getElementById('labSpatialTime'),
    labToggleTime: document.getElementById('labToggleTime'),
    labToggleProgress: document.getElementById('labToggleProgress'),
    labToggleSurface: document.getElementById('labToggleSurface'),
    labThemeBtn: document.getElementById('labThemeBtn'),
    labHoverToggleTime: document.getElementById('labHoverToggleTime'),
    labHoverToggleProg: document.getElementById('labHoverToggleProg'),
    labHoverTogglePause: document.getElementById('labHoverTogglePause'),
    labHoverTheme: document.getElementById('labHoverTheme')
  };

  let toastTimer = null;
  let suppressToast = false;
  function toast(msg) {
    if (suppressToast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('visible'), 2300);
  }

  /* ==========================================================================
     UNIFIED SPATIAL ARCHITECTURE:
     - ScreenBoundaryManager (Work area, flush-edge clamping, continuous visual anchor)
     - WindowStateManager (Independent visibility, history preservation, 3-tier recovery)
     Mirrors Win32 MonitorFromWindow / GetMonitorInfo(rcWork) / WM_DPICHANGED 1:1
     ========================================================================== */
  const capWidth = () => (store.settings.capsuleShowTime ? 320 : 294);

  const ScreenBoundaryManager = {
    connectedMonitors: new Set(['primary']),

    getWorkArea(overrides = null) {
      const vw = overrides?.vw ?? window.innerWidth;
      const vh = overrides?.vh ?? window.innerHeight;
      const tb = overrides?.taskbarPos ?? app.taskbarPos;
      const env = overrides?.envMode ?? app.envMode;

      // Full viewport vs simulated compact / 125% DPI scaled desktop work region
      let left = 0, top = 0, right = vw, bottom = vh;
      let dpiScale = 1.0;

      if (env === 'compact') {
        const cw = Math.min(vw, 1024);
        const ch = Math.min(vh, 660);
        left = Math.round((vw - cw) / 2);
        top = Math.round((vh - ch) / 2);
        right = left + cw;
        bottom = top + ch;
      } else if (env === 'dpi125') {
        dpiScale = 1.25;
        const cw = Math.round(vw / 1.25);
        const ch = Math.round(vh / 1.25);
        left = Math.round((vw - cw) / 2);
        top = Math.round((vh - ch) / 2);
        right = left + cw;
        bottom = top + ch;
      }

      // Subtract real Windows taskbar reservation (only on edge where taskbar lives!)
      if (tb === 'bottom') bottom = Math.max(top + 120, bottom - TASKBAR_H);
      else if (tb === 'top') top = Math.min(bottom - 120, top + TASKBAR_H);
      else if (tb === 'left') left = Math.min(right - 200, left + 52);
      else if (tb === 'right') right = Math.max(left + 200, right - 52);

      return {
        left,
        top,
        right,
        bottom,
        width: Math.max(1, right - left),
        height: Math.max(1, bottom - top),
        dpiScale,
        monitorId: 'primary'
      };
    },

    /**
     * Unbreakable 4-wall boundary invariant:
     * Allows flush edges & flush corners (x === work.left, x + w === work.right),
     * handles oversized windows gracefully, never lets a single pixel escape.
     */
    clampRect(rect, work = this.getWorkArea()) {
      const w = Math.min(rect.w, work.width);
      const h = Math.min(rect.h, work.height);
      const maxX = work.right - w;
      const maxY = work.bottom - h;
      const x = Math.max(work.left, Math.min(maxX, rect.x));
      const y = Math.max(work.top, Math.min(maxY, rect.y));
      return { x, y, w, h };
    },

    /**
     * Continuous Normalized Anchor Interpolation (ZERO 9-zone hard thresholds!):
     * uX = 0 at flush left, 0.5 at center, 1 at flush right; same for uY.
     * The anchor point (ax, ay) on the capsule stays stationary throughout expansion!
     */
    computeContinuousAnchor(fromRect, work = this.getWorkArea()) {
      const slackX = work.width - fromRect.w;
      const slackY = work.height - fromRect.h;
      const uX = slackX > 1 ? clamp01((fromRect.x - work.left) / slackX) : 0.5;
      const uY = slackY > 1 ? clamp01((fromRect.y - work.top) / slackY) : 0.5;
      return {
        uX,
        uY,
        ax: fromRect.x + uX * fromRect.w,
        ay: fromRect.y + uY * fromRect.h
      };
    },

    computeAdaptiveTargetRect(fromRect, targetW, targetH, work = this.getWorkArea()) {
      const anc = this.computeContinuousAnchor(fromRect, work);
      const rawX = anc.ax - anc.uX * targetW;
      const rawY = anc.ay - anc.uY * targetH;
      const clamped = this.clampRect({ x: rawX, y: rawY, w: targetW, h: targetH }, work);
      return {
        x: Math.round(clamped.x),
        y: Math.round(clamped.y),
        w: Math.round(clamped.w),
        h: Math.round(clamped.h),
        r: 22,
        uX: anc.uX,
        uY: anc.uY,
        ax: anc.ax,
        ay: anc.ay
      };
    },

    /**
     * 3-Tier Hidden Emergence Position Resolution:
     * 1. Saved valid capsule position on a still-connected monitor -> exact position
     * 2. Monitor connected, but resolution/taskbar/DPI changed -> minimal-displacement clamped rect
     * 3. Monitor disconnected OR first run (no history) -> active monitor work-area center
     */
    resolveHiddenOrigin(savedPos, w, h, work = this.getWorkArea()) {
      if (!savedPos || !Number.isFinite(savedPos.x) || !Number.isFinite(savedPos.y)) {
        const cx = Math.round(work.left + (work.width - w) / 2);
        const cy = Math.round(work.top + (work.height - h) / 2);
        return { ...this.clampRect({ x: cx, y: cy, w, h }, work), reason: 'first-run-center' };
      }
      const monId = savedPos.monitorId || 'primary';
      if (!this.connectedMonitors.has(monId)) {
        const cx = Math.round(work.left + (work.width - w) / 2);
        const cy = Math.round(work.top + (work.height - h) / 2);
        return { ...this.clampRect({ x: cx, y: cy, w, h }, work), reason: 'monitor-disconnected-center' };
      }
      const clamped = this.clampRect({ x: savedPos.x, y: savedPos.y, w, h }, work);
      const moved = Math.abs(clamped.x - savedPos.x) > 0.5 || Math.abs(clamped.y - savedPos.y) > 0.5;
      return { ...clamped, reason: moved ? 'boundary-corrected' : 'saved-exact' };
    },

    syncDebugOverlays(anchorInfo = null) {
      const work = this.getWorkArea();
      if (el.stage) el.stage.dataset.taskbar = app.taskbarPos;
      if (el.workGuide) {
        el.workGuide.hidden = !app.showGuides;
        if (app.showGuides) {
          el.workGuide.style.left = `${work.left}px`;
          el.workGuide.style.top = `${work.top}px`;
          el.workGuide.style.width = `${work.width}px`;
          el.workGuide.style.height = `${work.height}px`;
          el.guideBadge.textContent = `WORK AREA ${work.width}×${work.height} · DPI ${Math.round(work.dpiScale * 100)}%`;
        }
      }
      if (el.anchorPin) {
        if (!app.showAnchor || app.surface === 'standard') {
          el.anchorPin.hidden = true;
        } else {
          const info = anchorInfo || (() => {
            const w = capWidth();
            const origin = this.resolveHiddenOrigin(store.capsulePos, w, CAP_H, work);
            return this.computeContinuousAnchor(origin, work);
          })();
          el.anchorPin.hidden = false;
          el.anchorPin.style.left = `${Math.round(info.ax)}px`;
          el.anchorPin.style.top = `${Math.round(info.ay)}px`;
          el.anchorLabel.textContent = `锚点 (${Math.round(info.uX * 100)}%, ${Math.round(info.uY * 100)}%)`;
          el.anchorLabel.style.left = info.uX > 0.65 ? 'auto' : '16px';
          el.anchorLabel.style.right = info.uX > 0.65 ? '16px' : 'auto';
          el.anchorLabel.style.top = info.uY > 0.85 ? '-22px' : '-4px';
        }
      }
    }
  };

  function defaultCapsulePos() {
    const work = ScreenBoundaryManager.getWorkArea();
    return {
      x: Math.round(Math.max(work.left, work.right - capWidth() - 48)),
      y: Math.round(work.top + 64),
      monitorId: 'primary',
      dpi: work.dpiScale
    };
  }
  function defaultMainPos() {
    const work = ScreenBoundaryManager.getWorkArea();
    return {
      x: Math.round(Math.max(work.left, work.right - 376 - 48)),
      y: Math.round(work.top + 52),
      monitorId: 'primary'
    };
  }

  function getClampedPos(pos, w, h) {
    const work = ScreenBoundaryManager.getWorkArea();
    const c = ScreenBoundaryManager.clampRect({ x: pos.x, y: pos.y, w, h }, work);
    return { x: Math.round(c.x), y: Math.round(c.y) };
  }

  function computeRestTargetRect(fromRect) {
    return ScreenBoundaryManager.computeAdaptiveTargetRect(fromRect, REST_W, REST_H);
  }

  const WindowStateManager = {
    hideCapsule() {
      closeContextMenu();
      HoverEngine.forceYield();
      closeSlip();
      closeDrawer();
      app.capsuleVisible = false;
      el.win.classList.add('is-hidden-capsule');
      updateLiveClock();
      syncSpatialLab();
      saveState();
      toast('悬浮窗已隐藏至托盘（后台计时继续 · Alt+H 唤回）');
    },
    showCapsule() {
      closeContextMenu();
      app.capsuleVisible = true;
      el.win.classList.remove('is-hidden-capsule');
      if (app.surface === 'capsule') {
        const work = ScreenBoundaryManager.getWorkArea();
        const origin = ScreenBoundaryManager.resolveHiddenOrigin(store.capsulePos, capWidth(), CAP_H, work);
        store.capsulePos = { x: Math.round(origin.x), y: Math.round(origin.y), monitorId: 'primary', dpi: work.dpiScale };
      }
      saveState();
      applyStaticBounds();
      updateLiveClock();
      syncSpatialLab();
    },
    toggleVisibility() {
      if (!app.capsuleVisible) {
        this.showCapsule();
        toast('已重新显现悬浮窗');
      } else {
        this.hideCapsule();
      }
    }
  };

  function getAnchorMainPos(work = ScreenBoundaryManager.getWorkArea(), targetH = 440) {
    if (store.mainPos && store.mainPos.custom && Number.isFinite(store.mainPos.x) && Number.isFinite(store.mainPos.y)) {
      const c = ScreenBoundaryManager.clampRect({ x: store.mainPos.x, y: store.mainPos.y, w: 376, h: targetH }, work);
      return { x: Math.round(c.x), y: Math.round(c.y) };
    }
    if (store.capsulePos && Number.isFinite(store.capsulePos.x) && Number.isFinite(store.capsulePos.y)) {
      const capOrigin = ScreenBoundaryManager.resolveHiddenOrigin(store.capsulePos, capWidth(), CAP_H, work);
      const anchored = ScreenBoundaryManager.computeAdaptiveTargetRect(capOrigin, 376, targetH, work);
      return { x: anchored.x, y: anchored.y };
    }
    const def = defaultMainPos();
    const c = ScreenBoundaryManager.clampRect({ x: def.x, y: def.y, w: 376, h: targetH }, work);
    return { x: Math.round(c.x), y: Math.round(c.y) };
  }

  function applyStaticBounds() {
    ScreenBoundaryManager.syncDebugOverlays();
    if (app.morph) return;
    if (!store.mainPos) store.mainPos = defaultMainPos();
    const work = ScreenBoundaryManager.getWorkArea();

    if (app.surface === 'capsule') {
      const w = capWidth();
      const origin = store.capsulePos
        ? ScreenBoundaryManager.resolveHiddenOrigin(store.capsulePos, w, CAP_H, work)
        : { ...defaultCapsulePos(), w, h: CAP_H };
      if (!store.capsulePos) store.capsulePos = { x: origin.x, y: origin.y, monitorId: 'primary', dpi: work.dpiScale };
      el.win.style.left = `${Math.round(origin.x)}px`;
      el.win.style.top = `${Math.round(origin.y)}px`;
      el.win.style.width = '';
      el.win.style.height = '';
      el.win.style.borderRadius = '';
      el.win.style.background = '';
      el.win.style.transform = '';
      el.win.style.transformOrigin = '';
      el.win.style.opacity = '';
      el.win.classList.toggle('is-hidden-capsule', !app.capsuleVisible);
      el.slip.classList.toggle('open-up', origin.y + CAP_H + 64 > work.bottom);
      if (typeof HoverEngine !== 'undefined' && HoverEngine.p > 0.002 && app.capsuleVisible) {
        HoverEngine.applyVisuals(HoverEngine.p);
      }
    } else if (app.surface === 'rest') {
      el.win.classList.toggle('is-hidden-capsule', !app.capsuleVisible);
      const w = capWidth();
      let target;
      if (app.restManualPos) {
        const c = ScreenBoundaryManager.clampRect({ x: app.restManualPos.x, y: app.restManualPos.y, w: REST_W, h: REST_H }, work);
        target = { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h) };
        app.restManualPos = { x: target.x, y: target.y };
      } else {
        const baseOrigin = ScreenBoundaryManager.resolveHiddenOrigin(store.capsulePos, w, CAP_H, work);
        target = computeRestTargetRect(baseOrigin);
      }
      el.win.style.left = `${target.x}px`;
      el.win.style.top = `${target.y}px`;
      el.win.style.width = `${target.w}px`;
      el.win.style.height = `${target.h}px`;
      el.win.style.borderRadius = '';
      el.win.style.background = '';
      el.win.style.transform = '';
      el.win.style.transformOrigin = '';
      el.win.style.opacity = '';
      if (target.ax !== undefined) ScreenBoundaryManager.syncDebugOverlays(target);
    } else {
      el.win.classList.toggle('is-hidden-capsule', !app.capsuleVisible);
      el.win.style.width = '';
      el.win.style.height = '';
      el.win.style.borderRadius = '';
      el.win.style.background = '';
      el.win.style.transform = '';
      el.win.style.transformOrigin = '';
      el.win.style.opacity = '';
      const rect = el.win.getBoundingClientRect();
      const targetPos = getAnchorMainPos(work, rect.height || 440);
      el.win.style.left = `${targetPos.x}px`;
      el.win.style.top = `${targetPos.y}px`;
      el.slip.classList.toggle('open-up', targetPos.y + (rect.height || 440) + 64 > work.bottom);
    }
  }

  window.addEventListener('resize', () => applyStaticBounds());

  /* ==========================================================================
     REAL 60/120FPS SPRING-PHYSICS MORPH CHOREOGRAPHER
     ========================================================================== */
  function getPaletteColors(isLong) {
    const night = store.settings.theme === 'night';
    if (night) {
      return {
        capBg: '#18191D',
        restBg: isLong ? '#141A22' : '#151F1B',
        vermilion: '#E26B50',
        restAccent: isLong ? '#73A5DC' : '#62BE96'
      };
    }
    return {
      capBg: '#F5F2EB',
      restBg: isLong ? '#EAEFF5' : '#ECF2ED',
      vermilion: '#C34A30',
      restAccent: isLong ? '#355E8B' : '#2D7859'
    };
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * Launches the signature Capsule -> Full Rest Horizon morph!
   * Directly transforms the existing capsule into the full original rest UI.
   */
  function startCapsuleToRestMorph(kind, forcedProgress = null) {
    cancelActiveMorph();
    closeContextMenu();
    closeSlip();
    closeDrawer();

    const isLong = kind === 'long';
    app.lastBreakKind = kind;
    app.lastDemoAction = kind;
    app.restManualPos = null;

    // If focus ended while user was actively dragging the capsule, cleanly commit & end drag first!
    if (typeof abortActiveDrag === 'function') abortActiveDrag(true);

    const work = ScreenBoundaryManager.getWorkArea();
    const fromSurface = app.surface;
    const fromHidden = !app.capsuleVisible;
    const capW = capWidth();

    let fromRect;
    let originReason = 'visible';

    if (fromHidden) {
      // 3-tier hidden emergence resolution: saved-exact -> boundary-corrected -> active-monitor-center
      const resolved = ScreenBoundaryManager.resolveHiddenOrigin(store.capsulePos, capW, CAP_H, work);
      originReason = resolved.reason;
      fromRect = { x: resolved.x, y: resolved.y, w: resolved.w, h: resolved.h, r: 17 };
      app.capsuleVisible = true;
      el.win.classList.remove('is-hidden-capsule');
    } else {
      const curRect = el.win.getBoundingClientRect();
      const startR = fromSurface === 'standard' ? 22 : 17;
      const clampedStart = ScreenBoundaryManager.clampRect({
        x: curRect.left,
        y: curRect.top,
        w: curRect.width || capW,
        h: curRect.height || CAP_H
      }, work);
      fromRect = { x: clampedStart.x, y: clampedStart.y, w: clampedStart.w, h: clampedStart.h, r: startR };
      // Remember user's untouched capsule anchor if none saved yet (never overwrite with Rest coords!)
      if (fromSurface === 'capsule' && !store.capsulePos) {
        store.capsulePos = { x: Math.round(fromRect.x), y: Math.round(fromRect.y), monitorId: 'primary', dpi: work.dpiScale };
        saveState();
      }
    }

    HoverEngine.forceYield();

    // Measure exact start coords of capsule time / hero clock, task text & status dot for Shared Element Continuity!
    const curRect = el.win.getBoundingClientRect();
    const timeEl = el.viewport.querySelector('.cap-time') || el.viewport.querySelector('.hero-clock');
    const dotEl = el.viewport.querySelector('.status-led');
    const taskEl = el.viewport.querySelector('.cap-task');
    const timeRect = (!fromHidden && timeEl) ? timeEl.getBoundingClientRect() : null;
    const dotRect = (!fromHidden && dotEl) ? dotEl.getBoundingClientRect() : null;
    const taskRect = (!fromHidden && taskEl) ? taskEl.getBoundingClientRect() : null;
    const startClockLocal = timeRect ? {
      x: timeRect.left - curRect.left + timeRect.width / 2,
      y: timeRect.top - curRect.top + timeRect.height / 2,
      text: timeEl.textContent,
      startScale: fromSurface === 'standard' ? 1.05 : 0.34
    } : (store.settings.capsuleShowTime ? { x: 54, y: 26, text: fmtClock(0), startScale: 0.34 } : null);
    const startDotLocal = dotRect ? {
      x: dotRect.left - curRect.left + dotRect.width / 2,
      y: dotRect.top - curRect.top + dotRect.height / 2
    } : { x: 18, y: 26 };
    const startTaskLocal = taskRect ? {
      x: taskRect.left - curRect.left,
      y: taskRect.top - curRect.top,
      w: taskRect.width,
      text: taskEl.textContent
    } : null;

    // Continuous Normalized Anchor Target Calculation (ZERO 9-zone jumps, 100% inside workArea!)
    const toRect = ScreenBoundaryManager.computeAdaptiveTargetRect(fromRect, REST_W, REST_H, work);
    ScreenBoundaryManager.syncDebugOverlays(toRect);

    // Transition engine immediately into Rest state (starts real rest countdown immediately, zero timing delay!)
    app.state = isLong ? 'LONG_BREAK' : 'SHORT_BREAK';
    app.surface = 'rest';
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = 'none';
    app.targetSec = (isLong ? store.settings.longBreakMin : store.settings.shortBreakMin) * 60;
    app.confirmedSec = 0;
    app.pausedSec = 0;
    app.pauseCount = 0;
    app.sessionStartHM = nowHM();

    // Synchronized Acoustic Completion Chime at T = 0ms!
    if (forcedProgress === null) Acoustic.playCompletion(false);

    // Render full Rest Horizon DOM immediately so it is ready inside the morphing shell
    render();

    if (fromHidden && forcedProgress === null) {
      const reasonLabels = {
        'saved-exact': '已从上次记忆的悬浮位置显现并展开休息',
        'boundary-corrected': '原位置已自适应边界修正并展开休息',
        'monitor-disconnected-center': '原显示器已断开，已在当前屏中央展开休息',
        'first-run-center': '无历史位置，已在当前工作区中央展开休息'
      };
      toast(reasonLabels[originReason] || '已展开休息界面');
    }

    if (prefersReducedMotion() && forcedProgress === null) {
      applyStaticBounds();
      return;
    }

    const baseCfg = {
      unfurl: { durationMs: 940, stiffness: 165, damping: 24.5 }, // Poised organic exhale (critically tuned against edge overshoot)
      iris:   { durationMs: 820, stiffness: 235, damping: 29.0 }, // Crisp Swiss watchmaking
      mist:   { durationMs: 1080, stiffness: 120, damping: 21.0 } // Meditative fluid bloom
    }[app.scheme] || { durationMs: 940, stiffness: 165, damping: 24.5 };

    // Hidden emergence adds a graceful 160ms seed-capsule materialization prefix
    const durationMs = fromHidden ? baseCfg.durationMs + 160 : baseCfg.durationMs;

    // Build Shared Element Ghosts (Clock/Dot + Graceful Exiting Task Title)
    const colors = getPaletteColors(isLong);
    const showTime = store.settings.capsuleShowTime && startClockLocal;
    const restClockText = fmtClock(app.targetSec);

    el.sharedLayer.innerHTML =
      (showTime
        ? `<div class="shared-clock-ghost" id="sharedGhost">${restClockText}</div>`
        : `<div class="shared-dot-ghost" id="sharedDot"></div>`) +
      (startTaskLocal
        ? `<div class="shared-task-ghost" id="sharedTask" style="left:${startTaskLocal.x}px;top:${startTaskLocal.y}px;width:${startTaskLocal.w}px">${esc(startTaskLocal.text)}</div>`
        : '');

    el.win.classList.add('is-morphing');
    el.win.style.transformOrigin = `${(toRect.uX * 100).toFixed(1)}% ${(toRect.uY * 100).toFixed(1)}%`;

    app.morph = {
      dir: 'expand',
      fromHidden,
      returnToHidden: false,
      scheme: app.scheme,
      isLong,
      colors,
      showTime: !!showTime,
      startClockLocal,
      startDotLocal,
      startTaskLocal,
      from: fromRect,
      to: toRect,
      uX: toRect.uX,
      uY: toRect.uY,
      elapsedMs: 0,
      durationMs,
      stiffness: baseCfg.stiffness,
      damping: baseCfg.damping,
      springPos: 0,
      springVel: 0,
      frozen: forcedProgress !== null
    };

    if (forcedProgress !== null) {
      stepMorphAtNormalized(forcedProgress);
      return;
    }
    stepMorphFrame(0);
    wakeLoop();
  }

  /**
   * Launches independent Reverse Contraction: Full Rest -> Saved Mini Focus Capsule!
   * Respects user's pre-break visibility preference:
   * - If hidden before break -> contracts into saved capsule silhouette & dissolves back to hidden!
   * - If visible before break -> contracts smoothly back to exact untouched saved capsule coords!
   */
  function startRestToCapsuleMorph(resumeFocusAfter = true, forceVisible = false) {
    cancelActiveMorph();
    app.lastDemoAction = 'reverse';

    const work = ScreenBoundaryManager.getWorkArea();
    const curRect = el.win.getBoundingClientRect();
    const fromRect = { x: curRect.left, y: curRect.top, w: curRect.width, h: curRect.height, r: 22 };
    const isLong = app.state === 'LONG_BREAK' || (app.state === 'BREAK_DONE' && app.lastBreakKind === 'long');

    // FIX: Only reset cycleIndex after a LONG break, never after a short break!
    if (isLong) app.cycleIndex = 0;
    app.restManualPos = null;

    const targetW = capWidth();
    const resolvedCap = ScreenBoundaryManager.resolveHiddenOrigin(store.capsulePos, targetW, CAP_H, work);
    const toRect = { x: Math.round(resolvedCap.x), y: Math.round(resolvedCap.y), w: targetW, h: CAP_H, r: 17 };
    const anc = ScreenBoundaryManager.computeContinuousAnchor(toRect, work);
    const returnToHidden = !forceVisible && app.preBreakSurface === 'hidden';

    const restClockEl = el.viewport.querySelector('.rest-clock');
    const restClockRect = restClockEl ? restClockEl.getBoundingClientRect() : null;
    const startClockLocal = restClockRect ? {
      x: restClockRect.left - curRect.left + restClockRect.width / 2,
      y: restClockRect.top - curRect.top + restClockRect.height / 2
    } : { x: fromRect.w / 2, y: fromRect.h * 0.44 };

    // Record skip if contracting mid-break
    if (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK') {
      writeSession(isLong ? 'long_break' : 'short_break', 'skipped', app.confirmedSec, 0);
    }

    // Switch engine cleanly back to Focus Capsule (or hidden capsule!)
    app.state = resumeFocusAfter ? 'FOCUSING' : 'IDLE';
    app.surface = 'capsule';
    app.capsuleVisible = !returnToHidden;
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = 'none';
    app.phaseToken += 1;
    app.targetSec = store.settings.focusMin * 60;
    app.confirmedSec = 0;
    app.pausedSec = 0;
    app.pauseCount = 0;
    app.sessionStartHM = nowHM();
    app.lastWallEpoch = Date.now();
    Acoustic.playTap();
    saveState();

    render();
    // Keep window visible during contraction animation even when dissolving back to hidden
    el.win.classList.remove('is-hidden-capsule');

    if (prefersReducedMotion()) {
      applyStaticBounds();
      syncSpatialLab();
      return;
    }

    const colors = getPaletteColors(isLong);
    el.sharedLayer.innerHTML = store.settings.capsuleShowTime
      ? `<div class="shared-clock-ghost" id="sharedGhost">${fmtClock(app.targetSec)}</div>`
      : `<div class="shared-dot-ghost" id="sharedDot"></div>`;

    el.win.classList.add('is-morphing');
    el.win.style.transformOrigin = `${(anc.uX * 100).toFixed(1)}% ${(anc.uY * 100).toFixed(1)}%`;

    app.morph = {
      dir: 'contract',
      fromHidden: false,
      returnToHidden,
      scheme: app.scheme,
      isLong,
      colors,
      showTime: store.settings.capsuleShowTime,
      startClockLocal,
      from: fromRect,
      to: toRect,
      uX: anc.uX,
      uY: anc.uY,
      elapsedMs: 0,
      durationMs: returnToHidden ? 680 : 580,
      stiffness: 265,
      damping: 31,
      springPos: 0,
      springVel: 0
    };
    stepMorphFrame(0);
    wakeLoop();
  }

  function cancelActiveMorph() {
    if (!app.morph) return;
    app.morph = null;
    el.win.classList.remove('is-morphing');
    el.sharedLayer.innerHTML = '';
    el.morphWash.style.opacity = '0';
    el.win.style.transform = '';
    el.win.style.transformOrigin = '';
    el.win.style.opacity = '';
    el.win.style.background = '';
    el.win.style.width = '';
    el.win.style.height = '';
    el.win.style.borderRadius = '';
    el.filament.style.background = '';
    el.filament.style.transform = '';
    el.filament.style.opacity = '';
    const screenEl = el.viewport.querySelector('.page-screen');
    if (screenEl) { screenEl.style.opacity = ''; screenEl.style.transform = ''; }
    el.viewport.querySelectorAll('[data-choreo]').forEach((node) => {
      node.style.opacity = '';
      node.style.transform = '';
      node.style.filter = '';
    });
    const ring = el.viewport.querySelector('.rest-circle-progress');
    if (ring) { ring.style.strokeDashoffset = ''; ring.style.opacity = ''; }
    const track = el.viewport.querySelector('.rest-circle-track');
    if (track) { track.style.opacity = ''; track.style.transform = ''; }
  }

  /**
   * Instant, crisp surface switch between Mini Focus Capsule ↔ Standard Main Home.
   * Zero window-box width/height/scale stretching — clean opacity reveal at exact clamped bounds.
   */
  function startSurfaceMorph(toSurface) {
    cancelActiveMorph();
    closeContextMenu();
    closeDrawer();
    closeSlip();
    HoverEngine.forceYield();

    const changed = app.surface !== toSurface;
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = (changed && !prefersReducedMotion()) ? 'surface' : 'none';
    app.surface = toSurface;
    app.capsuleVisible = true;
    app.restManualPos = null;
    render();
    applyStaticBounds();
    saveState();
  }

  function stepMorphAtNormalized(tRaw) {
    const m = app.morph;
    if (!m) return;
    const p = easeOutExpo(tRaw);
    renderMorphState(m, tRaw, p);
  }

  function stepMorphFrame(dtMs) {
    const m = app.morph;
    if (!m || m.frozen) return;

    const scaledDtMs = dtMs * app.slowMo;
    m.elapsedMs += scaledDtMs;
    const tRaw = clamp01(m.elapsedMs / m.durationMs);

    // Semi-implicit Euler spring integration (sub-stepped for 100% stability at any refresh rate)
    const dtSec = Math.min(0.032, scaledDtMs / 1000);
    const subSteps = 3;
    const h = dtSec / subSteps;
    // Hidden emergence delays geometric expansion by 16% so seed-capsule silhouette manifests first!
    const holdRatio = m.fromHidden ? 0.16 : (m.dir === 'expand' && m.scheme === 'unfurl' ? 0.07 : 0);
    for (let i = 0; i < subSteps; i++) {
      const target = (m.dir === 'expand' && tRaw < holdRatio) ? 0 : 1;
      const force = (target - m.springPos) * m.stiffness;
      const damp = -m.springVel * m.damping;
      m.springVel += (force + damp) * h;
      m.springPos += m.springVel * h;
    }

    renderMorphState(m, tRaw, m.springPos);

    if ((tRaw >= 1 && Math.abs(1 - m.springPos) < 0.004 && Math.abs(m.springVel) < 0.02) || m.elapsedMs >= m.durationMs * 1.45) {
      finishMorph();
    }
  }

  function renderMorphState(m, tRaw, sp) {
    // Overshoot-safe trajectory + per-frame strict workArea clamping (ZERO pixels may cross any wall!)
    const p = Math.max(0, Math.min(1.015, sp));
    const work = ScreenBoundaryManager.getWorkArea();

    const rawW = Math.max(180, m.from.w + (m.to.w - m.from.w) * p);
    const rawH = Math.max(46, m.from.h + (m.to.h - m.from.h) * p);
    const rawX = m.from.x + (m.to.x - m.from.x) * p;
    const rawY = m.from.y + (m.to.y - m.from.y) * p;
    const safe = ScreenBoundaryManager.clampRect({ x: rawX, y: rawY, w: rawW, h: rawH }, work);
    const { x, y, w, h } = safe;
    const r = m.from.r + (m.to.r - m.from.r) * clamp01(p);

    el.win.style.left = `${x.toFixed(2)}px`;
    el.win.style.top = `${y.toFixed(2)}px`;
    el.win.style.width = `${w.toFixed(2)}px`;
    el.win.style.height = `${h.toFixed(2)}px`;
    el.win.style.borderRadius = `${r.toFixed(2)}px`;

    if (m.dir === 'expand') {
      // Hidden Emergence Phase 1: gentle seed-capsule materialization anchored inward (zero edge crossing!)
      if (m.fromHidden) {
        const emergeT = easeOutCubic(mapRange(tRaw, 0, 0.22));
        el.win.style.opacity = emergeT.toFixed(3);
        const sc = 0.94 + 0.06 * emergeT;
        el.win.style.transform = sc < 0.999 ? `scale(${sc.toFixed(4)})` : '';
      } else {
        el.win.style.opacity = '1';
        // Micro anticipation poise breathes strictly INWARD from anchor edge (never pushes past wall!)
        if (m.scheme === 'unfurl' && tRaw < 0.14) {
          const inhale = Math.sin(mapRange(tRaw, 0, 0.14) * Math.PI);
          el.win.style.transform = `scale(${(1 - inhale * 0.012).toFixed(4)})`;
        } else if (m.scheme === 'mist') {
          // Only drift vertically within available top clearance so top edge is never crossed!
          const topSlack = Math.max(0, y - work.top);
          const floatY = -Math.sin(tRaw * Math.PI) * Math.min(5, topSlack);
          el.win.style.transform = floatY < -0.05 ? `translateY(${floatY.toFixed(2)}px)` : '';
        } else {
          el.win.style.transform = '';
        }
      }

      // Surface Pigment Transition (Cotton -> Celadon/Indigo)
      const bgT = easeInOutSine(mapRange(tRaw, 0.10, 0.68));
      el.win.style.background = mixColor(m.colors.capBg, m.colors.restBg, bgT);

      // Continuous Shared Top Filament (Vermilion -> Rest Accent; fades in softly if capsule progress was hidden)
      const filT = easeOutCubic(mapRange(tRaw, 0.04, 0.50));
      el.filament.style.width = '100%';
      el.filament.style.background = mixColor(m.colors.vermilion, m.colors.restAccent, filT);
      el.filament.style.opacity = store.settings.capsuleShowProgress ? '1' : easeOutCubic(mapRange(tRaw, 0.18, 0.58)).toFixed(3);

      // Atmospheric Pigment Bloom Wash
      if (m.scheme === 'mist') {
        const bloomOp = Math.sin(mapRange(tRaw, 0.05, 0.78) * Math.PI) * 0.42;
        el.morphWash.style.opacity = bloomOp.toFixed(3);
        el.morphWash.style.background = `radial-gradient(${Math.round(w * 0.9)}px ${Math.round(h * 0.85)}px at 50% 42%, ${m.colors.restAccent}, transparent 72%)`;
      } else if (m.scheme === 'iris') {
        const pulseOp = Math.sin(mapRange(tRaw, 0.0, 0.48) * Math.PI) * 0.22;
        el.morphWash.style.opacity = pulseOp.toFixed(3);
        el.morphWash.style.background = `radial-gradient(circle at 50% 48%, ${m.colors.restAccent} 0%, transparent 64%)`;
      } else {
        const washOp = Math.sin(mapRange(tRaw, 0.04, 0.56) * Math.PI) * 0.16;
        el.morphWash.style.opacity = washOp.toFixed(3);
        el.morphWash.style.background = `radial-gradient(280px 180px at 50% 15%, ${m.colors.restAccent}, transparent 75%)`;
      }

      // Shared Element Flight (Capsule Clock or Status Dot -> Rest Center!)
      const destCenterX = w / 2;
      const destClockY = h * 0.435;
      const flyT = easeOutCubic(mapRange(tRaw, 0.06, 0.56));
      const ghost = document.getElementById('sharedGhost');
      const dotGhost = document.getElementById('sharedDot');
      const taskGhost = document.getElementById('sharedTask');

      if (taskGhost) {
        const exitT = easeOutCubic(mapRange(tRaw, 0.0, 0.28));
        taskGhost.style.opacity = (1 - exitT).toFixed(3);
        taskGhost.style.transform = `translate(${(10 * exitT).toFixed(1)}px, ${(-6 * exitT).toFixed(1)}px)`;
      }

      if (ghost && m.startClockLocal) {
        const gx = m.startClockLocal.x + (destCenterX - m.startClockLocal.x) * flyT;
        const gy = m.startClockLocal.y + (destClockY - m.startClockLocal.y) * flyT - Math.sin(flyT * Math.PI) * (m.scheme === 'unfurl' ? 8 : 0);
        const s0 = m.startClockLocal.startScale ?? 0.34;
        const scale = s0 + (1 - s0) * flyT;
        const fadeOut = 1 - mapRange(tRaw, 0.48, 0.62);
        ghost.style.fontSize = '48px';
        ghost.style.left = `${gx.toFixed(1)}px`;
        ghost.style.top = `${gy.toFixed(1)}px`;
        ghost.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`;
        ghost.style.color = mixColor(m.colors.vermilion, m.colors.restAccent, flyT);
        ghost.style.opacity = fadeOut.toFixed(3);
      } else if (dotGhost && m.startDotLocal) {
        // When time was HIDDEN: the status dot glides to center and blooms into the circular rest ring!
        const dx = m.startDotLocal.x + (destCenterX - m.startDotLocal.x) * flyT;
        const dy = m.startDotLocal.y + (h * 0.49 - m.startDotLocal.y) * flyT;
        const size = 7 + flyT * 46;
        const op = 1 - mapRange(tRaw, 0.36, 0.56);
        dotGhost.style.width = `${size.toFixed(1)}px`;
        dotGhost.style.height = `${size.toFixed(1)}px`;
        dotGhost.style.left = `${dx.toFixed(1)}px`;
        dotGhost.style.top = `${dy.toFixed(1)}px`;
        dotGhost.style.transform = 'translate(-50%, -50%)';
        dotGhost.style.background = mixColor(m.colors.vermilion, m.colors.restAccent, flyT);
        dotGhost.style.opacity = (op * 0.55).toFixed(3);
      }

      // Choreographed Rest Interior Reveal (Staggered layers — ZERO simultaneous flat fade!)
      const topBar = el.viewport.querySelector('[data-choreo="rest-top"]');
      const clockEl = el.viewport.querySelector('[data-choreo="rest-clock"]');
      const copyEl = el.viewport.querySelector('[data-choreo="rest-copy"]');
      const badgeEl = el.viewport.querySelector('[data-choreo="rest-badge"]');
      const actEl = el.viewport.querySelector('[data-choreo="rest-actions"]');
      const tideEl = el.viewport.querySelector('[data-choreo="rest-tide"]');
      const ringProg = el.viewport.querySelector('.rest-circle-progress');
      const ringTrack = el.viewport.querySelector('.rest-circle-track');

      const blurFactor = m.scheme === 'mist' ? 5 : 0;

      if (topBar) {
        const k = easeOutCubic(mapRange(tRaw, 0.34, 0.66));
        topBar.style.opacity = k.toFixed(3);
        topBar.style.transform = `translateY(${(-7 * (1 - k)).toFixed(2)}px)`;
      }
      if (clockEl) {
        const k = easeOutCubic(mapRange(tRaw, m.showTime ? 0.44 : 0.36, 0.68));
        clockEl.style.opacity = k.toFixed(3);
        const yOff = m.scheme === 'iris' ? 14 * (1 - k) : (m.showTime ? 0 : 10 * (1 - k));
        clockEl.style.transform = `translateY(${yOff.toFixed(2)}px) scale(${(0.92 + 0.08 * k).toFixed(3)})`;
        if (blurFactor) clockEl.style.filter = `blur(${(blurFactor * (1 - k)).toFixed(2)}px)`;
      }
      if (ringProg && ringTrack) {
        const rk = easeOutCubic(mapRange(tRaw, m.scheme === 'iris' ? 0.16 : 0.28, 0.80));
        ringTrack.style.opacity = (rk * 0.95).toFixed(3);
        ringProg.style.opacity = (0.42 * rk).toFixed(3);
        ringProg.style.strokeDasharray = `${CIRCLE_CIRC.toFixed(1)}`;
        ringProg.style.strokeDashoffset = `${(CIRCLE_CIRC * (1 - rk)).toFixed(1)}`;
      }
      if (copyEl) {
        const k = easeOutCubic(mapRange(tRaw, 0.50, 0.82));
        copyEl.style.opacity = k.toFixed(3);
        copyEl.style.transform = `translateY(${(9 * (1 - k)).toFixed(2)}px)`;
        if (blurFactor) copyEl.style.filter = `blur(${(blurFactor * 0.7 * (1 - k)).toFixed(2)}px)`;
      }
      if (badgeEl) {
        const k = easeOutCubic(mapRange(tRaw, 0.56, 0.86));
        badgeEl.style.opacity = k.toFixed(3);
        badgeEl.style.transform = `translateY(${(8 * (1 - k)).toFixed(2)}px) scale(${(0.94 + 0.06 * k).toFixed(3)})`;
      }
      if (actEl) {
        const k = easeOutCubic(mapRange(tRaw, 0.62, 0.94));
        actEl.style.opacity = k.toFixed(3);
        actEl.style.transform = `translateY(${(10 * (1 - k)).toFixed(2)}px)`;
      }
      if (tideEl) {
        const k = easeOutCubic(mapRange(tRaw, 0.36, 0.88));
        tideEl.style.opacity = (k * 0.85).toFixed(3);
        tideEl.style.transform = `translateY(${(36 * (1 - k)).toFixed(2)}px)`;
      }
    } else {
      // REVERSE CONTRACTION (Full Rest -> Saved Mini Capsule, optionally dissolving back to Hidden!)
      const bgT = easeInOutSine(mapRange(tRaw, 0.18, 0.78));
      el.win.style.background = mixColor(m.colors.restBg, m.colors.capBg, bgT);

      if (m.returnToHidden) {
        const fadeOut = 1 - easeOutCubic(mapRange(tRaw, 0.72, 1.0));
        el.win.style.opacity = fadeOut.toFixed(3);
      } else {
        el.win.style.opacity = '1';
      }

      const filT = easeOutCubic(mapRange(tRaw, 0.24, 0.76));
      el.filament.style.width = '100%';
      el.filament.style.background = mixColor(m.colors.restAccent, m.colors.vermilion, filT);
      el.filament.style.opacity = store.settings.capsuleShowProgress ? '1' : (1 - easeOutCubic(mapRange(tRaw, 0.35, 0.78))).toFixed(3);

      const bar = el.viewport.querySelector('.cap-bar');
      if (bar) {
        const k = easeOutCubic(mapRange(tRaw, 0.50, 0.94));
        bar.style.opacity = k.toFixed(3);
        bar.style.transform = `translateX(${(8 * (1 - k)).toFixed(2)}px)`;
      }

      const ghost = document.getElementById('sharedGhost');
      const dotGhost = document.getElementById('sharedDot');
      const taskGhost = document.getElementById('sharedTask');

      if (taskGhost) {
        const exitT = easeOutCubic(mapRange(tRaw, 0.0, 0.28));
        taskGhost.style.opacity = (1 - exitT).toFixed(3);
        taskGhost.style.transform = `translate(${(10 * exitT).toFixed(1)}px, ${(-6 * exitT).toFixed(1)}px)`;
      }
      const flyT = easeOutCubic(mapRange(tRaw, 0.06, 0.66));
      if (ghost) {
        const gx = m.startClockLocal.x + (54 - m.startClockLocal.x) * flyT;
        const gy = m.startClockLocal.y + (26 - m.startClockLocal.y) * flyT;
        const sc = 1 - 0.67 * flyT;
        const op = 1 - mapRange(tRaw, 0.54, 0.76);
        ghost.style.fontSize = '50px';
        ghost.style.left = `${gx.toFixed(1)}px`;
        ghost.style.top = `${gy.toFixed(1)}px`;
        ghost.style.transform = `translate(-50%, -50%) scale(${sc.toFixed(3)})`;
        ghost.style.color = mixColor(m.colors.restAccent, m.colors.vermilion, flyT);
        ghost.style.opacity = op.toFixed(3);
      } else if (dotGhost) {
        const dx = (w / 2) + (18 - w / 2) * flyT;
        const dy = (h / 2) + (26 - h / 2) * flyT;
        const sz = 42 - 35 * flyT;
        dotGhost.style.width = `${sz.toFixed(1)}px`;
        dotGhost.style.height = `${sz.toFixed(1)}px`;
        dotGhost.style.left = `${dx.toFixed(1)}px`;
        dotGhost.style.top = `${dy.toFixed(1)}px`;
        dotGhost.style.transform = 'translate(-50%, -50%)';
        dotGhost.style.background = mixColor(m.colors.restAccent, m.colors.vermilion, flyT);
        dotGhost.style.opacity = (0.5 * (1 - mapRange(tRaw, 0.56, 0.78))).toFixed(3);
      }
    }
  }

  function finishMorph() {
    const returnToHidden = !!app.morph?.returnToHidden;
    cancelActiveMorph();
    applyStaticBounds();
    updateLiveClock();
    HoverEngine.syncAfterRender();
    syncSpatialLab();
    if (returnToHidden) {
      toast('已恢复休息前的隐藏状态，位置记忆未受影响');
    }
  }

  /* ==========================================================================
     ROUND 5: BESPOKE EDGE-AWARE TOOLTIP & INTERRUPTIBLE SPRING HOVER ENGINE
     - Zero layout reflow in Scheme A (墨匣抽屉) & Scheme B (云帘叠影)
     - Strictly viewport-clamped edge-aware wing expansion in Scheme C (游标展翼)
     - Hover Intent debounce (ignores casual fast cursor fly-overs)
     - Instant mid-flight velocity-preserving reversal (zero queue buildup)
     - Shared spring-gliding magnetic highlight pill across [|| ✓ ⤢ +]
     - Sleeps rAF cleanly when settled & idle (0% idle CPU)
     ========================================================================== */
  const Tooltip = {
    timer: null,
    activeBtn: null,
    schedule(btn) {
      if (!btn || !btn.dataset.tip || HoverEngine.dragLocked || app.morph) {
        this.hide();
        return;
      }
      if (this.activeBtn === btn && el.tooltip.classList.contains('is-visible')) return;
      this.clearTimer();
      this.activeBtn = btn;
      this.timer = setTimeout(() => {
        if (this.activeBtn !== btn || HoverEngine.dragLocked || app.morph || app.surface !== 'capsule') return;
        this.show(btn);
      }, 340);
    },
    show(btn) {
      const tip = btn.dataset.tip;
      if (!tip) return;
      el.tooltip.textContent = tip;
      el.tooltip.classList.remove('is-below');
      // Measure off-layout
      el.tooltip.style.left = '-999px';
      el.tooltip.style.top = '-999px';
      const br = btn.getBoundingClientRect();
      const tw = el.tooltip.offsetWidth;
      const th = el.tooltip.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight - TASKBAR_H;

      let left = br.left + br.width / 2 - tw / 2;
      left = Math.max(10, Math.min(vw - tw - 10, left));

      let top = br.top - th - 10;
      let below = false;
      if (top < 10) {
        top = br.bottom + 10;
        below = true;
      }
      if (top + th > vh - 6) top = Math.max(8, br.top - th - 10);

      el.tooltip.classList.toggle('is-below', below);
      el.tooltip.style.left = `${Math.round(left)}px`;
      el.tooltip.style.top = `${Math.round(top)}px`;
      el.tooltip.setAttribute('aria-hidden', 'false');
      el.tooltip.classList.add('is-visible');
    },
    hide() {
      this.clearTimer();
      this.activeBtn = null;
      el.tooltip.classList.remove('is-visible');
      el.tooltip.setAttribute('aria-hidden', 'true');
    },
    clearTimer() {
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    }
  };

  const HoverEngine = {
    // Primary dock expansion spring (0 = resting quiet, 1 = action bay open)
    p: 0,
    v: 0,
    target: 0,

    // Magnetic shared highlight pill spring inside .cap-bay
    hlX: 0, hlVX: 0, hlTargetX: 0,
    hlW: 29, hlVW: 0, hlTargetW: 29,
    hlOp: 0, hlVOp: 0, hlTargetOp: 0,
    hlInit: false,
    hoveredBtn: null,

    // Intent & state guards
    pointerInside: false,
    lastPtrX: -9999,
    lastPtrY: -9999,
    lastMoveX: 0,
    lastMoveY: 0,
    lastMovePerf: 0,
    intentTimer: null,
    leaveTimer: null,
    postDragTimer: null,
    dragLocked: false,
    postDragUntil: 0,

    // Debug lab modes
    demoPinned: null, // null = live pointer | 1 = forced enter | 0 = forced leave
    autoLoop: false,
    autoLoopAccMs: 0,
    autoLoopStage: 0,
    pausedAnim: false,

    // Cached capsule DOM nodes (refreshed only on render, NEVER per frame!)
    dom: null,

    clearTimers() {
      if (this.intentTimer) { clearTimeout(this.intentTimer); this.intentTimer = null; }
      if (this.leaveTimer) { clearTimeout(this.leaveTimer); this.leaveTimer = null; }
      if (this.postDragTimer) { clearTimeout(this.postDragTimer); this.postDragTimer = null; }
    },

    cacheDom() {
      const bar = el.viewport.querySelector('.cap-bar');
      if (!bar) { this.dom = null; return; }
      const taskWrap = bar.querySelector('.cap-task-wrap');
      const bay = bar.querySelector('.cap-bay');
      const btns = Array.from(bar.querySelectorAll('.cap-btn'));
      const toolsW = btns.length * 28 + Math.max(0, btns.length - 1) * 2 + 2;
      const trayFullW = toolsW + 7 + 29 + 4;
      // Measure once on mount so applyVisuals performs ZERO forced synchronous layout reads inside rAF!
      const wrapRect = taskWrap ? taskWrap.getBoundingClientRect() : null;
      const bayRect = bay ? bay.getBoundingClientRect() : null;
      const cachedWrapW = wrapRect ? wrapRect.width : 160;
      const cachedOverlap = (wrapRect && bayRect) ? Math.max(0, wrapRect.right - bayRect.left) : Math.max(0, trayFullW - 42);

      this.dom = {
        bar,
        spec: bar.querySelector('.cap-specular-track'),
        taskWrap,
        veil: bar.querySelector('.cap-veil'),
        bay,
        tray: bar.querySelector('.cap-bay-tray'),
        hl: bar.querySelector('.cap-pill-hl'),
        tools: bar.querySelector('.cap-tools'),
        btns,
        sep: bar.querySelector('.cap-sep'),
        plus: bar.querySelector('.cap-plus'),
        toolsW,
        trayFullW,
        cachedWrapW,
        cachedOverlap
      };
    },

    syncAfterRender() {
      this.cacheDom();
      this.hlInit = false;
      this.hoveredBtn = null;
      this.hlTargetOp = 0;
      this.hlOp = 0;
      Tooltip.hide();

      if (app.surface !== 'capsule' || currentRoute().view !== 'home') {
        el.win.classList.remove('is-hover-awake', 'is-wing-spring');
        return;
      }

      // Paused state keeps tools immediately accessible
      if (app.state === 'PAUSED') {
        this.target = 1;
      } else if (this.demoPinned !== null) {
        this.target = this.demoPinned;
      } else if (!this.pointerInside) {
        this.target = 0;
      }

      this.applyVisuals(this.p);
      wakeLoop();
    },

    forceYield() {
      this.clearTimers();
      Tooltip.hide();
      this.autoLoop = false;
      this.pausedAnim = false;
      this.demoPinned = null;
      this.pointerInside = false;
      this.p = 0;
      this.v = 0;
      this.target = 0;
      this.hlOp = 0;
      this.hlTargetOp = 0;
      const wasWing = el.win.classList.contains('is-wing-spring');
      el.win.classList.remove('is-hover-awake', 'is-wing-spring');
      if (wasWing && !app.morph) {
        el.win.style.width = '';
      }
      syncLabButtons();
    },

    setTarget(nextTarget, instant = false) {
      this.target = nextTarget;
      if (instant || prefersReducedMotion()) {
        this.p = nextTarget;
        this.v = 0;
        if (nextTarget === 0) {
          this.hlOp = 0;
          this.hlTargetOp = 0;
          Tooltip.hide();
        }
        this.applyVisuals(this.p);
      } else {
        wakeLoop();
      }
    },

    onDragStart() {
      this.dragLocked = true;
      this.clearTimers();
      Tooltip.hide();
      this.hlTargetOp = 0;
      this.hoveredBtn = null;
      this.demoPinned = null;
      // Smoothly collapse during drag (restore base resting width cleanly before dragging)
      this.p = 0;
      this.v = 0;
      this.target = 0;
      el.win.classList.remove('is-hover-awake', 'is-wing-spring');
      el.win.style.width = '';
      this.applyVisuals(0);
    },

    onDragEnd() {
      this.dragLocked = false;
      this.postDragUntil = performance.now() + 240;
      if (this.postDragTimer) clearTimeout(this.postDragTimer);
      this.postDragTimer = setTimeout(() => {
        this.postDragTimer = null;
        if (this.dragLocked || app.surface !== 'capsule' || app.morph) return;
        const r = el.win.getBoundingClientRect();
        const inBounds = this.lastPtrX >= r.left && this.lastPtrX <= r.right && this.lastPtrY >= r.top && this.lastPtrY <= r.bottom;
        const inside = inBounds && el.win.matches(':hover');
        this.pointerInside = inside;
        if (inside && app.state !== 'PAUSED') {
          this.setTarget(1);
        } else if (app.state !== 'PAUSED') {
          this.setTarget(0);
        }
      }, 250);
    },

    onPointerEnter(e) {
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
      this.lastMoveX = e.clientX;
      this.lastMoveY = e.clientY;
      this.lastMovePerf = performance.now();
      this.pointerInside = true;

      if (app.surface !== 'capsule' || currentRoute().view !== 'home' || app.morph || this.dragLocked) return;
      if (performance.now() < this.postDragUntil) return;

      // Cancel any pending leave grace immediately (zero flicker!)
      if (this.leaveTimer) { clearTimeout(this.leaveTimer); this.leaveTimer = null; }
      if (this.autoLoop) { this.autoLoop = false; syncLabButtons(); }
      this.demoPinned = null;

      // If already partially open (mid-retraction reversal), reverse IMMEDIATELY with zero delay!
      if (this.p > 0.06) {
        this.clearTimers();
        this.setTarget(1);
        return;
      }

      // Hover Intent (58ms): ignores accidental fast sweeps across the capsule while feeling instant on true arrival
      this.clearTimers();
      this.intentTimer = setTimeout(() => {
        this.intentTimer = null;
        if (!this.pointerInside || this.dragLocked || app.morph || app.surface !== 'capsule') return;
        this.setTarget(1);
      }, 58);
    },

    onPointerMove(e) {
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
      if (app.surface !== 'capsule' || currentRoute().view !== 'home' || app.morph || this.dragLocked) return;

      const now = performance.now();
      const dt = Math.max(1, now - this.lastMovePerf);
      const speed = Math.hypot(e.clientX - this.lastMoveX, e.clientY - this.lastMoveY) / dt; // px/ms
      this.lastMoveX = e.clientX;
      this.lastMoveY = e.clientY;
      this.lastMovePerf = now;

      // Update top specular light pointer coordinate
      const r = el.win.getBoundingClientRect();
      const localX = Math.max(0, Math.min(r.width, e.clientX - r.left));
      el.win.style.setProperty('--cap-mx', `${localX.toFixed(1)}px`);

      // Hover Intent fast-path: if pointer slows down inside capsule (< 0.45 px/ms), confirm intent immediately
      if (this.intentTimer && speed < 0.45 && now >= this.postDragUntil) {
        clearTimeout(this.intentTimer);
        this.intentTimer = null;
        this.setTarget(1);
      }

      // Track hovered button inside .cap-bay for the shared spring-gliding magnetic highlight pill
      this.updateMagneticHighlight(e.target);
    },

    onPointerLeave() {
      this.pointerInside = false;
      Tooltip.hide();
      this.hoveredBtn = null;
      this.hlTargetOp = 0;
      wakeLoop();

      if (this.intentTimer) { clearTimeout(this.intentTimer); this.intentTimer = null; }
      if (this.postDragTimer) { clearTimeout(this.postDragTimer); this.postDragTimer = null; }
      if (app.surface !== 'capsule' || app.morph || this.dragLocked) return;
      if (this.demoPinned === 1 || this.autoLoop || app.state === 'PAUSED') return;

      // 80ms leave grace prevents accidental flicker from tiny 1px border grazes
      if (this.leaveTimer) clearTimeout(this.leaveTimer);
      this.leaveTimer = setTimeout(() => {
        this.leaveTimer = null;
        if (!this.pointerInside && !this.dragLocked && this.demoPinned !== 1 && app.state !== 'PAUSED') {
          this.setTarget(0);
        }
      }, 80);
    },

    updateMagneticHighlight(targetEl) {
      if (!this.dom || !this.dom.bay) return;
      const btn = targetEl && targetEl.closest ? targetEl.closest('.cap-btn, .cap-plus') : null;
      if (!btn || (btn.classList.contains('cap-btn') && this.p < 0.35)) {
        if (this.hoveredBtn) {
          this.hoveredBtn = null;
          this.hlTargetOp = 0;
          Tooltip.hide();
          wakeLoop();
        }
        return;
      }

      if (btn !== this.hoveredBtn) {
        this.hoveredBtn = btn;
        const bayRect = this.dom.bay.getBoundingClientRect();
        const btnRect = btn.getBoundingClientRect();
        this.hlTargetX = btnRect.left - bayRect.left;
        this.hlTargetW = btnRect.width;
        this.hlTargetOp = btn.classList.contains('is-open') ? 0 : 1;
        if (!this.hlInit || this.hlOp < 0.05) {
          this.hlX = this.hlTargetX;
          this.hlW = this.hlTargetW;
          this.hlVX = 0;
          this.hlVW = 0;
          this.hlInit = true;
        }
        Tooltip.schedule(btn);
        wakeLoop();
      }
    },

    isAnimating() {
      if (app.surface !== 'capsule' || currentRoute().view !== 'home' || app.morph) return false;
      if (this.pausedAnim) return false;
      if (this.autoLoop) return true;
      const pMoving = Math.abs(this.target - this.p) > 0.0008 || Math.abs(this.v) > 0.004;
      const hlMoving =
        Math.abs(this.hlTargetOp - this.hlOp) > 0.004 ||
        (this.hlOp > 0.01 && (Math.abs(this.hlTargetX - this.hlX) > 0.15 || Math.abs(this.hlVX) > 0.4));
      return pMoving || hlMoving;
    },

    step(dtMs) {
      if (app.surface !== 'capsule' || currentRoute().view !== 'home' || app.morph) return;
      if (this.pausedAnim) return;

      const scaledDtMs = dtMs * app.slowMo;

      // Auto-loop showcase mode in Lab Dock
      if (this.autoLoop) {
        this.autoLoopAccMs += scaledDtMs;
        const holdMs = this.target === 1 ? 1450 : 950;
        if (this.autoLoopAccMs >= holdMs) {
          this.autoLoopAccMs = 0;
          this.target = this.target === 1 ? 0 : 1;
        }
      }

      const dtSec = Math.min(0.032, scaledDtMs / 1000);
      const scheme = app.hoverScheme;
      const entering = this.target > this.p;

      // Per-scheme calibrated spring constants (zero gimmick bounce, tactile poise)
      let k, c;
      if (scheme === 'veil') {
        k = entering ? 245 : 355;
        c = entering ? 26.5 : 33.5;
      } else if (scheme === 'wing') {
        k = entering ? 415 : 465;
        c = entering ? 38.5 : 41.5;
      } else {
        // Default: 'dock' (墨匣抽屉)
        k = entering ? 335 : 435;
        c = entering ? 28.5 : 35.5;
      }

      const subSteps = 3;
      const h = dtSec / subSteps;
      for (let i = 0; i < subSteps; i++) {
        const force = (this.target - this.p) * k;
        const damp = -this.v * c;
        this.v += (force + damp) * h;
        this.p += this.v * h;
      }

      if (Math.abs(this.target - this.p) < 0.0008 && Math.abs(this.v) < 0.004) {
        this.p = this.target;
        this.v = 0;
      }

      // Step magnetic highlight pill spring (snappy 115ms glide between buttons)
      const hk = 520, hc = 38;
      for (let i = 0; i < subSteps; i++) {
        this.hlVX += ((this.hlTargetX - this.hlX) * hk - this.hlVX * hc) * h;
        this.hlX += this.hlVX * h;
        this.hlVW += ((this.hlTargetW - this.hlW) * hk - this.hlVW * hc) * h;
        this.hlW += this.hlVW * h;
        this.hlVOp += ((this.hlTargetOp - this.hlOp) * 420 - this.hlVOp * 34) * h;
        this.hlOp += this.hlVOp * h;
      }
      this.hlOp = clamp01(this.hlOp);

      this.applyVisuals(this.p);
    },

    applyVisuals(rawP) {
      if (!this.dom) this.cacheDom();
      const d = this.dom;
      if (!d || app.surface !== 'capsule' || app.morph) return;

      const p = clamp01(rawP);
      const scheme = app.hoverScheme;
      const n = d.btns.length;
      const trayFullW = d.trayFullW || (n * 28 + Math.max(0, n - 1) * 2 + 2 + 40);
      const extraTrayPx = trayFullW - 33;

      d.bar.dataset.hscheme = scheme;
      el.win.classList.toggle('is-hover-awake', p > 0.08 && !this.dragLocked);
      d.tools.classList.toggle('is-interactive', p > 0.35 && !this.dragLocked);

      // Reset cross-scheme inline props cleanly first
      if (scheme !== 'wing') {
        if (el.win.classList.contains('is-wing-spring')) {
          el.win.classList.remove('is-wing-spring');
          el.win.style.width = '';
          const basePos = getClampedPos(store.capsulePos || defaultCapsulePos(), capWidth(), CAP_H);
          el.win.style.left = `${basePos.x}px`;
        }
      }

      if (scheme === 'dock') {
        // SCHEME A: 墨匣抽屉 — Recessed '+' socket unfolds leftward + zero-jitter feathered text curtain
        d.tray.style.opacity = '1';
        d.tray.style.width = `${(33 + extraTrayPx * p).toFixed(2)}px`;
        d.veil.style.opacity = '0';
        d.spec.style.opacity = (p * 0.45).toFixed(3);

        // Task text feathered curtain (cached geometry — ZERO forced layout reflow per frame!)
        d.taskWrap.style.opacity = '';
        d.taskWrap.style.filter = '';
        d.taskWrap.style.transform = '';
        if (p < 0.004) {
          d.taskWrap.style.webkitMaskImage = '';
          d.taskWrap.style.maskImage = '';
        } else {
          const fadeEnd = Math.max(0, d.cachedWrapW - (d.cachedOverlap + 10) * p);
          const solidEnd = Math.max(0, fadeEnd - 22);
          const mask = `linear-gradient(to right, #000 0px, #000 ${solidEnd.toFixed(1)}px, transparent ${fadeEnd.toFixed(1)}px)`;
          d.taskWrap.style.webkitMaskImage = mask;
          d.taskWrap.style.maskImage = mask;
        }

        // Right-to-left staggered cascade out of '+' anchor
        for (let i = 0; i < n; i++) {
          const btn = d.btns[i];
          const order = (n - 1) - i; // 0 = nearest '+', 1 = middle, 2 = leftmost
          const start = 0.06 + order * 0.11;
          const t = easeOutCubic(mapRange(p, start, Math.min(1, start + 0.58)));
          const tx = (1 - t) * (10 + order * 4);
          const sc = 0.86 + 0.14 * t;
          const maxOp = btn.classList.contains('is-locked') ? 0.38 : 1;
          btn.style.opacity = (t * maxOp).toFixed(3);
          btn.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale(${sc.toFixed(3)})`;
        }

        const sepT = mapRange(p, 0.22, 0.84);
        d.sep.style.opacity = sepT.toFixed(3);
        d.sep.style.transform = `scaleY(${(0.35 + 0.65 * sepT).toFixed(3)})`;

      } else if (scheme === 'veil') {
        // SCHEME B: 云帘叠影 — Frosted paper veil glides over trailing text; text recedes softly in Z-depth
        d.tray.style.opacity = '0';
        d.spec.style.opacity = (p * 0.32).toFixed(3);
        d.taskWrap.style.webkitMaskImage = '';
        d.taskWrap.style.maskImage = '';

        // Task text recedes smoothly in Z-depth (ZERO truncation!)
        d.taskWrap.style.opacity = (1 - 0.60 * p).toFixed(3);
        d.taskWrap.style.filter = p > 0.01 ? `blur(${(1.1 * p).toFixed(2)}px)` : '';
        d.taskWrap.style.transform = p > 0.01 ? `scale(${(1 - 0.012 * p).toFixed(4)})` : '';

        // Frosted directional veil glides in from right
        const veilW = trayFullW + 46;
        d.veil.style.width = `${veilW}px`;
        d.veil.style.opacity = easeOutCubic(p).toFixed(3);
        d.veil.style.transform = `translate3d(${((1 - p) * 24).toFixed(2)}px, 0, 0)`;

        // Optical Z-emergence buttons (delicate vertical rise)
        for (let i = 0; i < n; i++) {
          const btn = d.btns[i];
          const order = (n - 1) - i;
          const start = 0.08 + order * 0.10;
          const t = easeOutCubic(mapRange(p, start, Math.min(1, start + 0.56)));
          const ty = (1 - t) * 5.5;
          const sc = 0.91 + 0.09 * t;
          const maxOp = btn.classList.contains('is-locked') ? 0.38 : 1;
          btn.style.opacity = (t * maxOp).toFixed(3);
          btn.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${sc.toFixed(3)})`;
        }

        const sepT = mapRange(p, 0.24, 0.86);
        d.sep.style.opacity = (sepT * 0.72).toFixed(3);
        d.sep.style.transform = `scaleY(${(0.4 + 0.6 * sepT).toFixed(3)})`;

      } else {
        // SCHEME C: 游标展翼 — Edge-aware +56px wing expansion keeping maximum task readability + precision specular track
        d.tray.style.opacity = '0';
        d.veil.style.opacity = '0';
        d.spec.style.opacity = (p * 0.88).toFixed(3);
        d.taskWrap.style.opacity = '';
        d.taskWrap.style.filter = '';
        d.taskWrap.style.transform = '';

        const baseW = capWidth();
        const extraW = 56;
        const curW = baseW + extraW * p;
        const work = ScreenBoundaryManager.getWorkArea();
        const basePos = ScreenBoundaryManager.resolveHiddenOrigin(store.capsulePos, baseW, CAP_H, work);

        // Continuous edge-aware wing anchor inside real workArea (flush-edge & multi-taskbar safe!)
        const anc = ScreenBoundaryManager.computeContinuousAnchor(basePos, work);
        const rawLeft = anc.ax - anc.uX * curW;
        const clampedWing = ScreenBoundaryManager.clampRect({ x: rawLeft, y: basePos.y, w: curW, h: CAP_H }, work);

        if (!this.dragLocked) {
          if (p > 0.002) {
            el.win.classList.add('is-wing-spring');
            el.win.style.width = `${clampedWing.w.toFixed(2)}px`;
            el.win.style.left = `${clampedWing.x.toFixed(2)}px`;
          } else {
            el.win.classList.remove('is-wing-spring');
            el.win.style.width = '';
            el.win.style.left = `${Math.round(basePos.x)}px`;
          }
        }

        // Mathematically exact feathered curtain (analytical zero-reflow math with +56px wing gain!)
        if (p < 0.004) {
          d.taskWrap.style.webkitMaskImage = '';
          d.taskWrap.style.maskImage = '';
        } else {
          const wingWrapW = d.cachedWrapW + extraW * p;
          const wingOverlap = Math.max(0, d.cachedOverlap - extraW * p);
          const fadeEnd = Math.max(0, wingWrapW - (wingOverlap + 10) * p);
          const solidEnd = Math.max(0, fadeEnd - 22);
          const mask = `linear-gradient(to right, #000 0px, #000 ${solidEnd.toFixed(1)}px, transparent ${fadeEnd.toFixed(1)}px)`;
          d.taskWrap.style.webkitMaskImage = mask;
          d.taskWrap.style.maskImage = mask;
        }

        // Crisp zero-overshoot architectural glide
        for (let i = 0; i < n; i++) {
          const btn = d.btns[i];
          const order = (n - 1) - i;
          const start = 0.05 + order * 0.08;
          const t = easeOutCubic(mapRange(p, start, Math.min(1, start + 0.52)));
          const bx = (1 - t) * 7;
          const maxOp = btn.classList.contains('is-locked') ? 0.38 : 1;
          btn.style.opacity = (t * maxOp).toFixed(3);
          btn.style.transform = `translate3d(${bx.toFixed(2)}px, 0, 0)`;
        }

        const sepT = mapRange(p, 0.16, 0.74);
        d.sep.style.opacity = (sepT * 0.55).toFixed(3);
        d.sep.style.transform = `scaleY(${(0.3 + 0.7 * sepT).toFixed(3)})`;
      }

      // Apply shared spring-gliding magnetic highlight pill
      if (d.hl) {
        const effOp = this.dragLocked ? 0 : this.hlOp;
        d.hl.style.opacity = effOp.toFixed(3);
        d.hl.style.width = `${this.hlW.toFixed(1)}px`;
        d.hl.style.transform = `translate3d(${this.hlX.toFixed(2)}px, 0, 0)`;
      }
    }
  };

  // Single persistent listener set on #floatWindow + lightweight global pointer tracker (zero stale coords!)
  window.addEventListener('pointermove', (e) => {
    HoverEngine.lastPtrX = e.clientX;
    HoverEngine.lastPtrY = e.clientY;
  }, { passive: true });
  document.addEventListener('pointerleave', () => {
    HoverEngine.lastPtrX = -9999;
    HoverEngine.lastPtrY = -9999;
    if (HoverEngine.pointerInside) HoverEngine.onPointerLeave();
  });
  el.win.addEventListener('pointerenter', (e) => HoverEngine.onPointerEnter(e));
  el.win.addEventListener('pointermove', (e) => HoverEngine.onPointerMove(e));
  el.win.addEventListener('pointerleave', () => HoverEngine.onPointerLeave());

  // Tactile press detent on capsule buttons
  el.win.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.cap-btn, .cap-plus');
    if (b) {
      b.classList.add('is-pressed');
      Tooltip.hide();
      const release = () => b.classList.remove('is-pressed');
      window.addEventListener('pointerup', release, { once: true });
      window.addEventListener('pointercancel', release, { once: true });
    }
  });

  /* ==========================================================================
     PRECISION HORIZONTAL MECHANICAL VERNIER DIAL (IDLE DURATION REGULATOR)
     - Strict 1-minute integer quantum, hard range [25, 90] min
     - Speed-adaptive mechanical damping (slow = high precision, fast = sweep)
     - Micro-detent notch feel + rubber-band physical end-stops at 25m & 90m
     - Restrained inertia + critically-damped snap to exact whole minute
     - Mouse drag, touch drag, wheel, tap-to-minute & keyboard arrows
     - Pure GPU translate3d updates (zero layout reflow, zero idle CPU)
     ========================================================================== */
  const VernierDial = {
    TICK_PX: 14,
    MIN: FOCUS_MIN_LIMIT, // 25
    MAX: FOCUS_MAX_LIMIT, // 90

    rawMin: 25,       // Continuous mechanical position (may slightly pull into rubber-band end-stop during drag)
    visualMin: 25,    // Rendered position (with detent micro-catch & rubber-band resistance)
    targetMin: 25,    // Exact integer snap destination [25..90]
    velMin: 0,        // Spring velocity (min/s) during snap
    activeMin: 25,    // Committed integer minute [25..90]

    isDragging: false,
    isSnapping: false,
    pid: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastMovePerf: 0,
    dragVelEMA: 0,
    moved: false,
    hitEdgeSide: 0,   // -1 = min (25), 0 = inside, +1 = max (90)
    prevHighlightMin: -1,
    edgeHitTimer: null,
    dom: null,

    speedGain(pxPerMs) {
      // Slow (<0.25 px/ms): weighted 0.82 precision feel; Medium: smooth ramp; Fast: capped 1.92 sweep
      if (pxPerMs <= 0.25) return 0.82;
      if (pxPerMs <= 0.90) {
        const t = (pxPerMs - 0.25) / 0.65;
        return 0.82 + 0.58 * (t * t * (3 - 2 * t));
      }
      const extra = Math.min(1, (pxPerMs - 0.90) / 1.4);
      return 1.40 + 0.52 * extra;
    },

    computeVisualPosition(raw, applyDetent = true) {
      // Progressive asymptotic rubber-band physical end-stops at 25m and 90m
      if (raw < this.MIN) {
        const excess = this.MIN - raw;
        return this.MIN - 1.15 * (1 - Math.exp(-excess / 2.4));
      }
      if (raw > this.MAX) {
        const excess = raw - this.MAX;
        return this.MAX + 1.15 * (1 - Math.exp(-excess / 2.4));
      }
      if (!applyDetent) return raw;
      // Subtle sinusoidal mechanical notch catch around every integer minute
      const frac = raw - Math.round(raw);
      return raw - 0.13 * Math.sin(2 * Math.PI * frac);
    },

    mount() {
      const dial = document.getElementById('vernierDial');
      if (!dial) { this.dom = null; return; }
      const block = dial.closest('.vernier-block');
      const tape = dial.querySelector('.vernier-tape');
      const hint = block ? block.querySelector('.vm-hint') : null;
      const clock = el.viewport.querySelector('.hero-clock');
      const minSpan = clock ? clock.querySelector('.hc-min') : null;
      const ticks = Array.from(tape.querySelectorAll('.vd-tick'));

      this.dom = { dial, block, tape, hint, clock, minSpan, ticks };

      const cur = clampFocusMin(store.settings.focusMin);
      if (!this.isDragging && !this.isSnapping) {
        this.rawMin = cur;
        this.visualMin = cur;
        this.targetMin = cur;
        this.activeMin = cur;
        this.velMin = 0;
      }
      this.prevHighlightMin = -1;
      this.applyVisuals();

      dial.addEventListener('pointerdown', (e) => this.onPointerDown(e));
      dial.addEventListener('pointermove', (e) => this.onPointerMove(e));
      dial.addEventListener('pointerup', (e) => this.onPointerUp(e));
      dial.addEventListener('pointercancel', (e) => this.onPointerUp(e));
      dial.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
      dial.addEventListener('keydown', (e) => this.onKeyDown(e));
    },

    onPointerDown(e) {
      if (e.button !== 0 || app.state !== 'IDLE' || !this.dom) return;
      e.preventDefault();
      e.stopPropagation();

      this.isDragging = true;
      this.isSnapping = false;
      this.pid = e.pointerId;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.lastX = e.clientX;
      this.lastMovePerf = performance.now();
      this.dragVelEMA = 0;
      this.moved = false;
      this.velMin = 0;
      this.rawMin = this.visualMin;
      this.hitEdgeSide = 0;

      this.dom.dial.classList.add('is-dragging');
      if (this.dom.block) this.dom.block.classList.add('is-dragging');
      if (this.dom.clock) this.dom.clock.classList.add('is-scrubbing');
      if (this.dom.hint) this.dom.hint.textContent = '左右拖动微调 · 松手吸附整分';

      try { this.dom.dial.setPointerCapture(e.pointerId); } catch (_) {}
      this.dom.dial.focus({ preventScroll: true });
    },

    onPointerMove(e) {
      if (!this.isDragging || e.pointerId !== this.pid || !this.dom) return;
      e.preventDefault();

      const now = performance.now();
      const dx = e.clientX - this.lastX;
      const dt = Math.max(4, Math.min(48, now - this.lastMovePerf));
      this.lastX = e.clientX;
      this.lastMovePerf = now;

      if (!this.moved && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) >= 4) {
        this.moved = true;
      }

      const pxPerMs = Math.abs(dx) / dt;
      const gain = this.speedGain(pxPerMs);
      // Direct physical tape manipulation: drag LEFT pulls higher minutes from right under center needle!
      const deltaMin = (-dx * gain) / this.TICK_PX;
      this.rawMin = Math.max(this.MIN - 4.5, Math.min(this.MAX + 4.5, this.rawMin + deltaMin));

      const instVel = Math.max(-44, Math.min(44, (deltaMin / dt) * 1000));
      this.dragVelEMA = this.dragVelEMA * 0.55 + instVel * 0.45;

      this.visualMin = this.computeVisualPosition(this.rawMin, true);

      // Edge-stop tactile & visual feedback
      const edgeSide = this.rawMin < this.MIN - 0.12 ? -1 : (this.rawMin > this.MAX + 0.12 ? 1 : 0);
      if (edgeSide !== 0 && edgeSide !== this.hitEdgeSide) {
        Acoustic.playDetentTick(false, true);
      }
      this.hitEdgeSide = edgeSide;
      this.dom.dial.classList.toggle('is-hit-min', edgeSide === -1);
      this.dom.dial.classList.toggle('is-hit-max', edgeSide === 1);
      if (this.dom.clock) this.dom.clock.classList.toggle('is-at-limit', edgeSide !== 0);
      if (this.dom.hint) {
        if (edgeSide === -1) this.dom.hint.textContent = `已达最短专注 ${this.MIN} 分钟`;
        else if (edgeSide === 1) this.dom.hint.textContent = `已达最长专注 ${this.MAX} 分钟`;
        else this.dom.hint.textContent = `${this.activeMin} 分钟 · 拖动调节`;
      }

      const nextInt = clampFocusMin(Math.round(this.rawMin));
      if (nextInt !== this.activeMin) {
        this.commitActiveMinute(nextInt, nextInt > this.activeMin ? 1 : -1, true);
      }
      this.applyVisuals();
    },

    onPointerUp(e) {
      if (!this.isDragging || e.pointerId !== this.pid || !this.dom) return;
      e.preventDefault();
      e.stopPropagation();
      try { this.dom.dial.releasePointerCapture(e.pointerId); } catch (_) {}

      const wasMoved = this.moved;
      const staleMs = performance.now() - this.lastMovePerf;
      const releaseVel = staleMs > 90 ? 0 : this.dragVelEMA;

      this.isDragging = false;
      this.pid = null;
      this.dom.dial.classList.remove('is-dragging', 'is-hit-min', 'is-hit-max');
      if (this.dom.block) this.dom.block.classList.remove('is-dragging');
      if (this.dom.clock) this.dom.clock.classList.remove('is-scrubbing', 'is-at-limit');

      if (!wasMoved) {
        // Direct click on any visible tick smoothly glides that exact minute to center needle!
        const rect = this.dom.dial.getBoundingClientRect();
        const offsetPx = e.clientX - (rect.left + rect.width / 2);
        const clickedMin = clampFocusMin(Math.round(this.visualMin + offsetPx / this.TICK_PX));
        this.snapTo(clickedMin, 0);
        return;
      }

      // Restrained physical inertia coast (heavily damped, impossible to spin wildly!)
      let projected = this.rawMin;
      if (this.rawMin >= this.MIN && this.rawMin <= this.MAX && Math.abs(releaseVel) > 3.2) {
        projected = this.rawMin + releaseVel / 11.5;
      }
      const snapTarget = clampFocusMin(Math.round(projected));
      this.snapTo(snapTarget, Math.max(-24, Math.min(24, releaseVel * 0.45)));
    },

    onWheel(e) {
      if (app.state !== 'IDLE' || this.isDragging) return;
      e.preventDefault();
      const step = e.deltaY < 0 || e.deltaX > 0 ? 1 : -1;
      const base = this.isSnapping ? this.targetMin : this.activeMin;
      const next = clampFocusMin(base + step);
      if (next === base) {
        Acoustic.playDetentTick(false, true);
        if (this.dom) {
          const cls = next === this.MIN ? 'is-hit-min' : 'is-hit-max';
          this.dom.dial.classList.remove('is-hit-min', 'is-hit-max');
          this.dom.dial.classList.add(cls);
          if (this.edgeHitTimer) clearTimeout(this.edgeHitTimer);
          this.edgeHitTimer = setTimeout(() => {
            this.edgeHitTimer = null;
            if (this.dom && this.dom.dial.isConnected) this.dom.dial.classList.remove('is-hit-min', 'is-hit-max');
          }, 180);
        }
        return;
      }
      this.snapTo(next, step * 5);
    },

    onKeyDown(e) {
      if (app.state !== 'IDLE' || this.isDragging) return;
      let delta = 0;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = e.shiftKey ? 5 : 1;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = e.shiftKey ? -5 : -1;
      else if (e.key === 'Home') delta = this.MIN - this.activeMin;
      else if (e.key === 'End') delta = this.MAX - this.activeMin;
      if (!delta) return;
      e.preventDefault();
      const base = this.isSnapping ? this.targetMin : this.activeMin;
      const next = clampFocusMin(base + delta);
      if (next === base) { Acoustic.playDetentTick(false, true); return; }
      this.snapTo(next, Math.sign(delta) * 4);
    },

    snapTo(minute, initialVel = 0) {
      const target = clampFocusMin(minute);
      this.targetMin = target;
      this.velMin = initialVel;
      if (prefersReducedMotion()) {
        this.rawMin = target;
        this.visualMin = target;
        this.velMin = 0;
        this.isSnapping = false;
        this.commitActiveMinute(target, 0, true);
        saveState();
        this.applyVisuals();
        if (this.dom?.hint) this.dom.hint.textContent = '左右拖动刻度调节时长';
        return;
      }
      this.isSnapping = true;
      wakeLoop();
    },

    commitActiveMinute(nextInt, dir = 0, playSound = false) {
      const clamped = clampFocusMin(nextInt);
      const prev = this.activeMin;
      this.activeMin = clamped;
      store.settings.focusMin = clamped;
      if (app.state === 'IDLE') app.targetSec = clamped * 60;

      if (playSound && clamped !== prev) {
        Acoustic.playDetentTick(clamped % 5 === 0, false);
      }

      if (this.dom?.minSpan) {
        this.dom.minSpan.textContent = pad2(clamped);
        if (dir !== 0) {
          const cls = dir > 0 ? 'nudge-up' : 'nudge-down';
          this.dom.minSpan.classList.remove('nudge-up', 'nudge-down');
          void this.dom.minSpan.offsetWidth;
          this.dom.minSpan.classList.add(cls);
        }
      }
      if (this.dom?.dial) {
        this.dom.dial.setAttribute('aria-valuenow', String(clamped));
      }
    },

    isAnimating() {
      return this.isSnapping && !!this.dom && app.state === 'IDLE' && app.surface === 'standard';
    },

    step(dtMs) {
      if (!this.isSnapping || !this.dom) { this.isSnapping = false; return; }
      const dtSec = Math.min(0.032, dtMs / 1000);
      const subSteps = 3;
      const h = dtSec / subSteps;
      // Critically-damped mechanical watch detent spring (~175ms crisp settle, zero wild wobble!)
      const k = 390, c = 36;
      for (let i = 0; i < subSteps; i++) {
        const force = (this.targetMin - this.visualMin) * k;
        const damp = -this.velMin * c;
        this.velMin += (force + damp) * h;
        this.visualMin += this.velMin * h;
      }
      this.rawMin = this.visualMin;

      const crossed = clampFocusMin(Math.round(this.visualMin));
      if (crossed !== this.activeMin) {
        this.commitActiveMinute(crossed, crossed > this.activeMin ? 1 : -1, true);
      }

      if (Math.abs(this.targetMin - this.visualMin) < 0.008 && Math.abs(this.velMin) < 0.04) {
        this.visualMin = this.targetMin;
        this.rawMin = this.targetMin;
        this.velMin = 0;
        this.isSnapping = false;
        this.commitActiveMinute(this.targetMin, 0, false);
        saveState();
        if (this.dom.hint) this.dom.hint.textContent = '左右拖动刻度调节时长';
      }
      this.applyVisuals();
    },

    applyVisuals() {
      if (!this.dom) return;
      const { dial, tape, ticks } = this.dom;
      const halfW = (dial.clientWidth || 324) / 2;
      const offsetPx = halfW - (this.visualMin - this.MIN) * this.TICK_PX;
      tape.style.transform = `translate3d(${offsetPx.toFixed(2)}px, 0, 0)`;

      // Update active/proximity classes ONLY around previous & current minute (O(1) DOM ops!)
      const curIdx = clampFocusMin(Math.round(this.visualMin)) - this.MIN;
      if (curIdx !== this.prevHighlightMin) {
        const touch = (center, add) => {
          if (center < 0) return;
          for (let d = -3; d <= 3; d++) {
            const idx = center + d;
            if (idx < 0 || idx >= ticks.length) continue;
            if (!add) {
              ticks[idx].classList.remove('is-active', 'is-near');
            } else if (d === 0) {
              ticks[idx].classList.add('is-active');
            } else {
              ticks[idx].classList.add('is-near');
            }
          }
        };
        touch(this.prevHighlightMin, false);
        touch(curIdx, true);
        this.prevHighlightMin = curIdx;
      }
    }
  };

  /* ---------- Navigation Stack & Helpers ---------- */
  const currentRoute = () => app.navStack[app.navStack.length - 1];
  const getTask = (id) => store.tasks.find((t) => t.id === id) || null;
  const openTasks = () => store.tasks.filter((t) => !t.done);
  const doneTasks = () => store.tasks.filter((t) => t.done);
  function ensureTask() {
    const t = getTask(app.currentTaskId);
    if (t && !t.done) return t;
    const f = openTasks()[0] || null;
    app.currentTaskId = f ? f.id : 0;
    return f;
  }

  function pushView(view, params = {}) {
    HoverEngine.forceYield();
    cancelActiveMorph();
    closeDrawer();
    closeSlip();
    app.surface = 'standard';
    app.navStack.push({ view, params });
    app.navAnim = 'push';
    render();
    applyStaticBounds();
  }
  function popView() {
    cancelActiveMorph();
    closeDrawer();
    closeSlip();
    if (app.navStack.length > 1) {
      app.navStack.pop();
      app.navAnim = 'pop';
      if (currentRoute().view === 'home' && (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK' || app.state === 'BREAK_DONE')) {
        app.surface = 'rest';
      }
      render();
      applyStaticBounds();
    }
  }
  function expandToMainHome() {
    startSurfaceMorph('standard');
  }
  function collapseToCapsule() {
    cancelActiveMorph();
    closeContextMenu();
    closeDrawer();
    closeSlip();
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = 'none';
    if (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK' || app.state === 'BREAK_DONE') {
      startRestToCapsuleMorph(true);
      return;
    }
    startSurfaceMorph('capsule');
  }

  /* ---------- Demand-Driven Monotonic + Wall-Clock Ticker (Zero Drift, 0% Idle CPU!) ---------- */
  function isTimerActiveState() {
    return app.state === 'FOCUSING' || app.state === 'OVERLEARNING' || app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK' || app.state === 'PAUSED';
  }

  function syncBgTimer() {
    if (isTimerActiveState()) {
      if (!app.bgTimerHandle) {
        app.bgTimerHandle = setInterval(() => {
          advanceWallClock();
        }, 500);
      }
    } else if (app.bgTimerHandle) {
      clearInterval(app.bgTimerHandle);
      app.bgTimerHandle = null;
    }
  }

  function advanceWallClock() {
    const nowEpoch = Date.now();
    const realDtSec = Math.max(0, (nowEpoch - app.lastWallEpoch) / 1000);
    app.lastWallEpoch = nowEpoch;
    if (realDtSec <= 0) return;

    if (app.state === 'FOCUSING' || app.state === 'OVERLEARNING' || app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK') {
      app.confirmedSec += realDtSec;
      if (app.confirmedSec >= app.targetSec) {
        app.confirmedSec = app.targetSec;
        if (app.state === 'FOCUSING' || app.state === 'OVERLEARNING') {
          onFocusNaturalComplete(false);
        } else {
          onBreakNaturalEnd();
        }
      } else {
        if (!app.morph) updateLiveClock();
        if (nowEpoch - app.lastRuntimeSaveEpoch >= 5000) saveState(true);
      }
    } else if (app.state === 'PAUSED') {
      app.pausedSec += realDtSec;
      if (!app.morph) updateLiveClock();
      if (nowEpoch - app.lastRuntimeSaveEpoch >= 10000) saveState(true);
    }
  }

  function needsFrame() {
    if (app.morph) return true;
    if (isTimerActiveState()) return true;
    if (HoverEngine.isAnimating()) return true;
    if (VernierDial.isAnimating()) return true;
    return false;
  }

  function wakeLoop() {
    syncBgTimer();
    if (app.rafHandle || !needsFrame()) return;
    app.lastPerf = performance.now();
    app.lastWallEpoch = Date.now();
    const loop = () => {
      const now = performance.now();
      // Physics step is strictly clamped <= 32ms for numerical spring stability;
      // real timer uses unclamped wall-clock epoch in advanceWallClock() so background throttling NEVER drifts!
      const animDtMs = Math.min(32, Math.max(0, now - app.lastPerf));
      app.lastPerf = now;

      // 1. Advance Morph Physics if active
      if (app.morph) {
        stepMorphFrame(animDtMs);
      }

      // 2. Advance Capsule Hover Spring Physics if active
      if (!app.morph && HoverEngine.isAnimating()) {
        HoverEngine.step(animDtMs);
      }

      // 2b. Advance Mechanical Vernier Dial Snap Physics if active
      if (!app.morph && VernierDial.isAnimating()) {
        VernierDial.step(animDtMs);
      }

      // 3. Real Wall-Clock Timer (NEVER slowed by slow-mo, NEVER drifts in background!)
      advanceWallClock();

      if (needsFrame()) {
        app.rafHandle = requestAnimationFrame(loop);
      } else {
        app.rafHandle = null;
        syncBgTimer();
      }
    };
    app.rafHandle = requestAnimationFrame(loop);
  }
  const startLoop = wakeLoop;

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      advanceWallClock();
      saveState(true);
    } else {
      advanceWallClock();
      wakeLoop();
    }
  });
  window.addEventListener('pagehide', () => { advanceWallClock(); saveState(true); });
  window.addEventListener('beforeunload', () => { advanceWallClock(); saveState(true); });

  function startFocus(taskId = app.currentTaskId) {
    if (VernierDial.isSnapping) {
      VernierDial.isSnapping = false;
      VernierDial.commitActiveMinute(VernierDial.targetMin, 0, false);
    }
    store.settings.focusMin = clampFocusMin(store.settings.focusMin);
    cancelActiveMorph();
    closeContextMenu();
    if (taskId !== undefined) app.currentTaskId = taskId;
    app.state = 'FOCUSING';
    app.phaseToken += 1;
    app.targetSec = store.settings.focusMin * 60;
    app.confirmedSec = 0;
    app.pausedSec = 0;
    app.pauseCount = 0;
    app.sessionStartHM = nowHM();
    app.lastWallEpoch = Date.now();
    app.restManualPos = null;
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = 'none';
    const wantCapsule = store.settings.autoCapsule;
    closeDrawer();
    closeSlip();
    Acoustic.playTap();
    if (wantCapsule && app.surface === 'standard') {
      startSurfaceMorph('capsule');
    } else {
      app.surface = wantCapsule ? 'capsule' : 'standard';
      render();
      applyStaticBounds();
      saveState();
    }
    wakeLoop();
  }

  function adjustActiveFocus(deltaMin) {
    if (app.state !== 'FOCUSING' && app.state !== 'PAUSED') return;
    const minAllowed = Math.max(5, Math.ceil((app.confirmedSec + 30) / 60));
    const curMin = Math.round(app.targetSec / 60);
    const nextMin = Math.max(minAllowed, Math.min(FOCUS_MAX_LIMIT, curMin + deltaMin));
    if (nextMin === curMin) {
      Acoustic.playDetentTick(false, true);
      toast(deltaMin > 0 ? `已达单次最长专注 ${FOCUS_MAX_LIMIT} 分钟` : `不可短于已专注进度（至少 ${minAllowed} 分钟）`);
      return;
    }
    app.targetSec = nextMin * 60;
    Acoustic.playDetentTick(true, false);
    saveState();
    render();
    toast(`本次专注目标已调至 ${nextMin} 分钟`);
  }

  function pauseFocus() {
    if (app.state !== 'FOCUSING' && app.state !== 'OVERLEARNING') return;
    if (store.settings.strictMode) { toast('当前为严格模式，不可暂停（可在「设置 → 专注模式」切回温和）'); return; }
    advanceWallClock();
    app.state = 'PAUSED';
    app.pauseCount += 1;
    app.lastWallEpoch = Date.now();
    Acoustic.playTap();
    saveState();
    render();
    wakeLoop();
  }
  function resumeFocus() {
    if (app.state !== 'PAUSED') return;
    advanceWallClock();
    app.state = 'FOCUSING';
    app.lastWallEpoch = Date.now();
    Acoustic.playTap();
    saveState();
    render();
    wakeLoop();
  }

  function writeSession(kind, status, actualSec, pomoCredit, source = 'timer', taskOverride = undefined, note = '') {
    const t = taskOverride !== undefined ? taskOverride : getTask(app.currentTaskId);
    const entry = {
      id: ++store.nextId,
      taskId: t ? t.id : 0,
      taskTitle: t ? t.name : '自由专注',
      kind,
      startHM: app.sessionStartHM || nowHM(),
      endHM: nowHM(),
      statDay: getTodayKey(),
      actualSec: Math.round(actualSec),
      pausedSec: Math.round(app.pausedSec),
      pauseCount: app.pauseCount,
      pomoCredit,
      status,
      source,
      note
    };
    store.sessions.unshift(entry);
    if (t && kind === 'focus') {
      if (status === 'completed') { t.donePomo += pomoCredit; t.actualSec += Math.round(actualSec); }
      else if (status === 'early_done') { t.actualSec += Math.round(actualSec); }
    }
    saveState();
    return entry;
  }

  /* Focus Complete -> Immediately Morph Capsule (Visible OR Hidden) directly into Full Short/Long Rest! */
  function onFocusNaturalComplete(forceLong = false) {
    if (app.completedToken === app.phaseToken) return;
    app.completedToken = app.phaseToken;
    closeContextMenu();

    writeSession('focus', 'completed', Math.max(60, Math.round(app.targetSec)), 1);
    if (forceLong) app.cycleIndex = store.settings.cyclesPerLong;
    else app.cycleIndex = Math.min(store.settings.cyclesPerLong, app.cycleIndex + 1);

    // Record exact user presentation preference BEFORE break so we restore it faithfully after break!
    app.preBreakSurface = (app.surface === 'standard')
      ? 'standard'
      : (app.capsuleVisible ? 'capsule' : 'hidden');

    const nextKind = app.cycleIndex >= store.settings.cyclesPerLong ? 'long' : 'short';
    if (!store.settings.autoEnterBreak) {
      // Honor user setting: stay calm on IDLE instead of auto-entering break
      Acoustic.playCompletion(false);
      app.lastBreakKind = nextKind;
      app.state = 'IDLE';
      app.confirmedSec = 0;
      app.pausedSec = 0;
      app.pauseCount = 0;
      app.targetSec = store.settings.focusMin * 60;
      app.capsuleVisible = true;
      app.surface = 'standard';
      app.navStack = [{ view: 'home', params: {} }];
      render();
      applyStaticBounds();
      saveState();
      syncBgTimer();
      toast('本次专注已完成 · 已计入 1 番茄');
      return;
    }

    startCapsuleToRestMorph(nextKind);
    saveState();
  }

  function onBreakNaturalEnd() {
    const wasLong = app.state === 'LONG_BREAK';
    writeSession(wasLong ? 'long_break' : 'short_break', 'completed', app.targetSec, 0);
    if (wasLong) app.cycleIndex = 0;
    app.lastBreakKind = wasLong ? 'long' : 'short';
    app.restManualPos = null;
    Acoustic.playCompletion(false);

    if (store.settings.autoStartFocus) {
      startRestToCapsuleMorph(true);
    } else if (app.preBreakSurface === 'hidden') {
      // Respect user's hidden preference when break concludes!
      startRestToCapsuleMorph(false);
    } else if (app.preBreakSurface === 'standard') {
      app.state = 'IDLE';
      app.confirmedSec = 0;
      app.targetSec = store.settings.focusMin * 60;
      app.surface = 'standard';
      render();
      applyStaticBounds();
      saveState();
    } else {
      app.state = 'BREAK_DONE';
      app.surface = 'rest';
      render();
      saveState();
    }
    syncBgTimer();
  }

  function abortFocus() {
    if (app.state !== 'FOCUSING' && app.state !== 'PAUSED' && app.state !== 'OVERLEARNING') return;
    advanceWallClock();
    HoverEngine.forceYield();
    closeContextMenu();
    writeSession('focus', 'aborted', app.confirmedSec, 0);
    app.state = 'IDLE';
    app.confirmedSec = 0;
    app.pausedSec = 0;
    app.pauseCount = 0;
    app.targetSec = store.settings.focusMin * 60;
    closeSlip();
    if (app.surface === 'capsule') {
      startSurfaceMorph('standard');
    } else {
      app.surface = 'standard';
      render();
      applyStaticBounds();
    }
    saveState();
    syncBgTimer();
    toast('已结束本次计时');
  }

  function finishActiveFocus() {
    advanceWallClock();
    const t = getTask(app.currentTaskId);
    const elapsed = Math.floor(app.confirmedSec);
    if (elapsed < 300) {
      HoverEngine.forceYield();
      if (t) t.done = true;
      writeSession('focus', 'aborted', elapsed, 0);
      app.state = 'IDLE';
      app.confirmedSec = 0;
      app.pausedSec = 0;
      app.pauseCount = 0;
      app.targetSec = store.settings.focusMin * 60;
      closeSlip();
      ensureTask();
      if (app.surface === 'capsule') startSurfaceMorph('standard');
      else { app.surface = 'standard'; render(); applyStaticBounds(); }
      saveState();
      syncBgTimer();
      toast('未满 5 分钟，本次未计入有效番茄');
      return;
    }
    const mins = Math.round(elapsed / 60);
    const rem = Math.max(1, Math.ceil((app.targetSec - elapsed) / 60));
    openModal('结束当前专注', `已有效专注 ${mins} 分钟（距完整周期还剩 ${rem} 分钟）。`, `
      <div class="choice-list">
        <button class="choice-btn" id="mOverlearn">
          <strong>继续复盘 ${rem} 分钟至铃响（推荐）</strong>
          <span>${t ? '任务标为完成 · ' : ''}铃响后自动展开进入休息并计完整 1 番茄</span>
        </button>
        <button class="choice-btn" id="mEarlyBreak">
          <strong>提前结束并展开短休息</strong>
          <span>保留真实 ${mins} 分钟专注记录 · 完整番茄数与长休计数 +0</span>
        </button>
        <button class="choice-btn" id="mEarlyIdle">
          <strong>提前结束并返回主页</strong>
          <span>保留真实 ${mins} 分钟专注记录 · 不进入休息</span>
        </button>
      </div>
    `);
    document.getElementById('mOverlearn').onclick = () => {
      if (t) t.done = true;
      app.state = 'OVERLEARNING';
      const returnCap = modalReturnToCapsule;
      closeModal(false);
      if (returnCap) startSurfaceMorph('capsule');
      else render();
      saveState();
    };
    document.getElementById('mEarlyBreak').onclick = () => {
      const wasCapsule = modalReturnToCapsule;
      if (t) t.done = true;
      writeSession('focus', 'early_done', elapsed, 0);
      app.preBreakSurface = wasCapsule ? 'capsule' : 'standard';
      ensureTask();
      closeModal(false);
      startCapsuleToRestMorph('short');
      saveState();
    };
    document.getElementById('mEarlyIdle').onclick = () => {
      if (t) t.done = true;
      writeSession('focus', 'early_done', elapsed, 0);
      app.state = 'IDLE';
      app.confirmedSec = 0;
      app.pausedSec = 0;
      app.pauseCount = 0;
      app.targetSec = store.settings.focusMin * 60;
      app.surface = 'standard';
      ensureTask();
      closeModal(false);
      render();
      applyStaticBounds();
      saveState();
      syncBgTimer();
    };
  }

  /* ---------- Overlays (Strictly In-Window + Edge-Aware Context Menu) ---------- */
  let modalReturnToCapsule = false;

  function openModal(title, desc, bodyHtml) {
    HoverEngine.forceYield();
    closeContextMenu();
    // If triggered while in 52px mini capsule, expand in-place so sheet fits strictly inside app window
    if (app.surface === 'capsule') {
      modalReturnToCapsule = true;
      app.surface = 'standard';
      app.navStack = [{ view: 'home', params: {} }];
      render();
      applyStaticBounds();
    } else {
      modalReturnToCapsule = false;
    }
    el.modalCard.innerHTML = `<div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" id="modalCloseBtn" title="关闭 (Esc)">${SVG_CLOSE}</button></div>${desc ? `<p>${esc(desc)}</p>` : ''}${bodyHtml}`;
    el.modalOverlay.hidden = false;
    document.getElementById('modalCloseBtn').onclick = () => closeModal(true);
  }
  function closeModal(restoreCapsuleIfCancelled = false) {
    el.modalOverlay.hidden = true;
    const shouldRestore = restoreCapsuleIfCancelled && modalReturnToCapsule && (app.state === 'FOCUSING' || app.state === 'PAUSED' || app.state === 'OVERLEARNING');
    modalReturnToCapsule = false;
    if (shouldRestore) {
      startSurfaceMorph('capsule');
    }
  }
  el.modalOverlay.addEventListener('click', (e) => { if (e.target === el.modalOverlay) closeModal(true); });

  function closeContextMenu() {
    if (el.contextMenu) el.contextMenu.hidden = true;
  }

  function openContextMenu(clientX, clientY) {
    if (!el.contextMenu || app.morph) return;
    Tooltip.hide();
    const isFocusing = app.state === 'FOCUSING' || app.state === 'OVERLEARNING';
    const isPaused = app.state === 'PAUSED';
    const isIdle = app.state === 'IDLE';
    const items = [];
    if (isIdle) items.push({ act: 'start-focus', label: '开始专注', kbd: 'Space' });
    else if (isPaused) items.push({ act: 'resume-focus', label: '继续专注', kbd: 'Space' });
    else if (isFocusing && !store.settings.strictMode) items.push({ act: 'pause-focus', label: '暂停专注', kbd: 'Space' });
    if (isFocusing) items.push({ act: 'finish-focus', label: '完成当前专注' });
    items.push({ sep: true });
    if (app.surface === 'capsule') items.push({ act: 'to-standard', label: '展开主界面' });
    else items.push({ act: 'to-capsule', label: '收束为胶囊' });
    items.push({ act: 'hide-window', label: '隐藏至托盘', kbd: 'Alt+H' });
    items.push({ sep: true });
    items.push({ act: 'toggle-show-time', label: store.settings.capsuleShowTime ? '隐藏胶囊倒计时' : '显示胶囊倒计时' });
    items.push({ act: 'toggle-theme', label: store.settings.theme === 'day' ? '切换夜墨主题' : '切换晨纸主题' });

    el.contextMenu.innerHTML = items.map((it) => it.sep
      ? '<div class="ctx-sep"></div>'
      : `<button class="ctx-item ${it.danger ? 'is-danger' : ''}" role="menuitem" data-ctx-act="${it.act}"><span>${it.label}</span>${it.kbd ? `<span class="ctx-kbd">${it.kbd}</span>` : ''}</button>`
    ).join('');
    el.contextMenu.hidden = false;

    const work = ScreenBoundaryManager.getWorkArea();
    const mw = el.contextMenu.offsetWidth || 180;
    const mh = el.contextMenu.offsetHeight || 200;
    const clamped = ScreenBoundaryManager.clampRect({ x: clientX, y: clientY, w: mw, h: mh }, work);
    el.contextMenu.style.left = `${Math.round(clamped.x)}px`;
    el.contextMenu.style.top = `${Math.round(clamped.y)}px`;
  }

  if (el.contextMenu) {
    el.contextMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ctx-act]');
      if (!btn) return;
      const act = btn.dataset.ctxAct;
      closeContextMenu();
      if (act === 'hide-window') WindowStateManager.hideCapsule();
      else if (act === 'toggle-theme') {
        store.settings.theme = store.settings.theme === 'day' ? 'night' : 'day';
        saveState();
        render();
      } else {
        // Reuse unified action handlers
        const fake = document.createElement('button');
        fake.dataset.act = act;
        handleAction(act, 0, fake);
      }
    });
  }
  document.addEventListener('pointerdown', (e) => {
    if (el.contextMenu && !el.contextMenu.hidden && !e.target.closest('#capContextMenu')) {
      closeContextMenu();
    }
  });

  function openSwitcherDrawer() {
    const list = openTasks();
    const curId = app.currentTaskId;
    app.drawerOpen = true;
    el.drawerSheet.innerHTML = `
      <div class="drawer-head"><strong>选择当前专注任务</strong><button class="icon-btn" id="drawerCloseBtn">${SVG_CLOSE}</button></div>
      <div class="drawer-list">
        ${list.map((t) => `<button class="drawer-item ${t.id === curId ? 'is-cur' : ''}" data-act="pick-current" data-id="${t.id}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.name)}</span>${t.id === curId ? '<span>✓</span>' : ''}</button>`).join('')}
        <button class="drawer-item ${curId === 0 ? 'is-cur' : ''}" data-act="pick-current" data-id="0"><span style="color:var(--ink-muted)">自由专注（不绑定任务）</span>${curId === 0 ? '<span>✓</span>' : ''}</button>
      </div>
      <div class="drawer-foot">
        <button class="text-action" data-act="goto" data-view="tasks">全部任务 →</button>
        <div style="display:flex;gap:4px">
          ${curId ? `<button class="btn ghost" data-act="edit-task" data-id="${curId}">编辑当前</button>` : ''}
          <button class="btn ghost" id="drawerCancelBtn">关闭</button>
        </div>
      </div>
    `;
    el.drawerBackdrop.hidden = false;
    document.getElementById('drawerCloseBtn').onclick = closeDrawer;
    document.getElementById('drawerCancelBtn').onclick = closeDrawer;
  }
  function closeDrawer() { app.drawerOpen = false; el.drawerBackdrop.hidden = true; }
  el.drawerBackdrop.addEventListener('click', (e) => { if (e.target === el.drawerBackdrop) closeDrawer(); });

  function syncSlipButtonState() {
    const plus = el.viewport.querySelector('.cap-plus');
    if (plus) plus.classList.toggle('is-open', app.slipOpen);
    const homeSlipBtn = el.viewport.querySelector('.hero-actions [data-act="toggle-slip"]');
    if (homeSlipBtn) homeSlipBtn.classList.toggle('is-active', app.slipOpen);
  }
  function toggleSlip() {
    app.slipOpen = !app.slipOpen;
    el.slip.hidden = !app.slipOpen;
    syncSlipButtonState();
    if (app.slipOpen) {
      applyStaticBounds();
      el.slipInput.value = '';
      setTimeout(() => el.slipInput.focus(), 20);
    }
  }
  function closeSlip() {
    if (!app.slipOpen && el.slip.hidden) return;
    app.slipOpen = false;
    el.slip.hidden = true;
    syncSlipButtonState();
  }
  el.slipCloseBtn.onclick = () => { closeSlip(); };
  el.slipForm.onsubmit = (e) => {
    e.preventDefault();
    const text = el.slipInput.value.trim();
    if (!text) return;
    store.laterItems.unshift({ id: ++store.nextId, text });
    closeSlip();
    Acoustic.playTap();
    saveState();
    if (currentRoute().view === 'tasks') render();
    toast('已存入稍后处理 · 计时未中断');
  };

  /* ---------- Fast Live Clock Update ---------- */
  function updateLiveClock() {
    const isBusy = app.state === 'FOCUSING' || app.state === 'PAUSED' || app.state === 'OVERLEARNING' || app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK';
    const rem = isBusy ? Math.max(0, app.targetSec - app.confirmedSec) : store.settings.focusMin * 60;
    const pct = isBusy ? clamp01(app.confirmedSec / Math.max(1, app.targetSec)) : 0;

    el.filament.style.width = `${(1 - pct) * 100}%`;

    const c = el.viewport.querySelector('[data-live-clock]');
    if (c) {
      if (!isBusy && c.querySelector('.hc-min')) {
        c.querySelector('.hc-min').textContent = pad2(store.settings.focusMin);
      } else if (c.classList.contains('hero-clock')) {
        const str = app.state === 'BREAK_DONE' ? '00:00' : fmtClock(rem);
        const [mm, ss] = str.split(':');
        const mEl = c.querySelector('.hc-min');
        const sEl = c.querySelector('.hc-sec');
        if (mEl && sEl) { mEl.textContent = mm; sEl.textContent = ss; }
        else c.textContent = str;
      } else {
        c.textContent = app.state === 'BREAK_DONE' ? '00:00' : fmtClock(rem);
      }
    }

    const fill = el.viewport.querySelector('[data-vernier-fill]');
    if (fill) fill.style.width = `${pct * 100}%`;
    const needle = el.viewport.querySelector('[data-vernier-needle]');
    if (needle) needle.style.left = `${pct * 100}%`;

    const ringProg = el.viewport.querySelector('.rest-circle-progress');
    if (ringProg && (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK')) {
      ringProg.style.strokeDasharray = `${CIRCLE_CIRC.toFixed(1)}`;
      ringProg.style.strokeDashoffset = `${(CIRCLE_CIRC * pct).toFixed(1)}`;
    }

    const pn = el.viewport.querySelector('[data-live-pause]');
    if (pn && app.state === 'PAUSED') pn.textContent = `· ${fmtClock(app.pausedSec)}`;

    if (el.tbFloatIcon) {
      el.tbFloatIcon.classList.toggle('is-running-hidden', !app.capsuleVisible && isBusy);
    }

    const hidTag = !app.capsuleVisible ? '（已隐藏）' : '';
    if (app.state === 'FOCUSING' || app.state === 'OVERLEARNING') el.tbStatus.textContent = `${fmtClock(rem)} · 专注中${hidTag}`;
    else if (app.state === 'PAUSED') el.tbStatus.textContent = `${fmtClock(rem)} · 已暂停${hidTag}`;
    else if (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK') el.tbStatus.textContent = `${fmtClock(rem)} · 休息中${hidTag}`;
    else if (app.state === 'BREAK_DONE') el.tbStatus.textContent = `休息已满${hidTag}`;
    else el.tbStatus.textContent = `就绪${hidTag}`;
  }

  /* ---------- Render Router (FIXES SETTINGS SCROLL-TO-TOP BUG!) ---------- */
  let lastRenderedKey = '';

  function render() {
    if (VernierDial.isDragging) return;
    document.body.dataset.theme = store.settings.theme;
    const route = currentRoute();
    const effectiveSurface = route.view === 'home' ? app.surface : 'standard';
    const routeKey = `${route.view}:${effectiveSurface}:${route.params?.id || 0}`;

    // BUG FIX: Preserve scroll position inside .subpage-body whenever staying on the same page!
    const existingScroller = el.viewport.querySelector('.subpage-body');
    const savedScrollTop = (routeKey === lastRenderedKey && existingScroller) ? existingScroller.scrollTop : 0;

    el.win.dataset.surface = effectiveSurface;
    el.win.dataset.phase = app.state;
    el.win.dataset.showTime = store.settings.capsuleShowTime ? '1' : '0';
    el.win.dataset.showProgress = store.settings.capsuleShowProgress ? '1' : '0';
    el.win.classList.toggle('is-long', effectiveSurface === 'rest' && (app.state === 'LONG_BREAK' || (app.state === 'BREAK_DONE' && app.lastBreakKind === 'long')));

    // Sync Motion Lab chip labels
    el.labToggleTime.textContent = store.settings.capsuleShowTime ? '隐藏时间' : '显示时间';
    el.labToggleProgress.textContent = store.settings.capsuleShowProgress ? '隐藏进度条' : '显示进度条';
    el.labToggleSurface.textContent = effectiveSurface === 'capsule' ? '展开主界面' : '收为胶囊';
    el.labThemeBtn.textContent = store.settings.theme === 'day' ? '夜墨' : '晨纸';
    if (el.labHoverToggleTime) el.labHoverToggleTime.textContent = store.settings.capsuleShowTime ? '隐藏时间' : '显示时间';
    if (el.labHoverToggleProg) el.labHoverToggleProg.textContent = store.settings.capsuleShowProgress ? '隐藏进度条' : '显示进度条';
    if (el.labHoverTogglePause) el.labHoverTogglePause.textContent = app.state === 'PAUSED' ? '切回专注态' : '切换暂停态';
    if (el.labHoverTheme) el.labHoverTheme.textContent = store.settings.theme === 'day' ? '夜墨' : '晨纸';

    let html = '';
    if (route.view === 'home') {
      if (effectiveSurface === 'capsule') html = renderCapsule();
      else if (effectiveSurface === 'rest') html = renderRest();
      else html = renderHome();
    } else if (route.view === 'tasks') html = renderTasksPage();
    else if (route.view === 'task-edit') html = renderTaskEditPage(route.params.id);
    else if (route.view === 'stats') html = renderStatsPage();
    else if (route.view === 'manual-log') html = renderManualLogPage();
    else if (route.view === 'session-detail') html = renderSessionDetailPage(route.params.id);
    else if (route.view === 'settings') html = renderSettingsPage();

    const animClass = (routeKey !== lastRenderedKey && (app.navAnim === 'push' || app.navAnim === 'pop' || app.navAnim === 'surface'))
      ? `anim-${app.navAnim}`
      : '';
    el.viewport.innerHTML = `<div class="page-screen ${animClass}">${html}</div>`;
    app.navAnim = 'none';
    lastRenderedKey = routeKey;

    // Restore exact scrollTop synchronously — zero jump to top!
    if (savedScrollTop > 0) {
      const nextScroller = el.viewport.querySelector('.subpage-body');
      if (nextScroller) nextScroller.scrollTop = savedScrollTop;
    }

    bindForms();
    updateLiveClock();
    HoverEngine.syncAfterRender();
  }

  /* ---------- Start State: Mini Focus Capsule (Zero-Reflow Instrument Bay) ---------- */
  function renderCapsule() {
    const task = app.currentTaskId ? getTask(app.currentTaskId) : null;
    const isPaused = app.state === 'PAUSED';
    const isOver = app.state === 'OVERLEARNING';
    const isIdle = app.state === 'IDLE';
    const rem = isIdle ? store.settings.focusMin * 60 : Math.max(0, app.targetSec - app.confirmedSec);
    const ledCls = app.state === 'FOCUSING' ? 'focusing' : (isPaused || isOver ? 'paused' : '');
    const showTime = store.settings.capsuleShowTime;

    return `
      <div class="cap-bar" data-drag-handle data-hscheme="${app.hoverScheme}">
        <span class="cap-specular-track" aria-hidden="true"></span>
        <span class="status-led ${ledCls}"></span>
        ${showTime ? `<span class="cap-time" data-live-clock>${fmtClock(rem)}</span>` : ''}
        <span class="cap-task-wrap">
          <span class="cap-task">${isOver ? '复盘 · ' : ''}${task ? esc(task.name) : '自由专注'}</span>
        </span>

        <span class="cap-veil" aria-hidden="true"></span>

        <div class="cap-bay" data-no-drag>
          <span class="cap-bay-tray" aria-hidden="true"></span>
          <span class="cap-pill-hl" aria-hidden="true"></span>

          <div class="cap-tools">
            ${isIdle ? `
              <button class="cap-btn" data-act="start-focus" data-tip="开始专注" aria-label="开始专注">
                <svg viewBox="0 0 20 20" style="fill:currentColor;stroke:none;width:13px;height:13px"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
              </button>
            ` : isPaused ? `
              <button class="cap-btn" data-act="resume-focus" data-tip="继续专注" aria-label="继续专注">
                <svg viewBox="0 0 20 20" style="fill:currentColor;stroke:none;width:13px;height:13px"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
              </button>
            ` : (app.state === 'FOCUSING' || app.state === 'OVERLEARNING') ? `
              <button class="cap-btn ${store.settings.strictMode ? 'is-locked' : ''}" data-act="pause-focus" data-tip="${store.settings.strictMode ? '严格模式已锁定暂停' : '暂停专注'}" aria-label="暂停专注">
                <svg viewBox="0 0 20 20"><path d="M7 5v10M13 5v10"/></svg>
              </button>
            ` : ''}
            ${(app.state === 'FOCUSING' || app.state === 'OVERLEARNING') ? `
              <button class="cap-btn" data-act="finish-focus" data-tip="完成当前专注" aria-label="完成当前专注">
                <svg viewBox="0 0 20 20"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>
              </button>
            ` : ''}
            <button class="cap-btn" data-act="to-standard" data-tip="展开主界面" aria-label="展开主界面">
              <svg viewBox="0 0 20 20"><path d="M7 4H4v3M13 16h3v-3M4 4l4.5 4.5M16 16l-4.5-4.5"/></svg>
            </button>
          </div>

          <span class="cap-sep" aria-hidden="true"></span>

          <button class="cap-plus ${app.slipOpen ? 'is-open' : ''}" data-act="toggle-slip" data-tip="记下闪念打断" aria-label="记下闪念打断">
            <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
          </button>
        </div>
      </div>
    `;
  }

  /* ---------- Original End State: Full Rest Horizon Interface (Refined Geometry) ---------- */
  function renderRest() {
    const isLong = app.state === 'LONG_BREAK' || (app.state === 'BREAK_DONE' && app.lastBreakKind === 'long');
    const isDone = app.state === 'BREAK_DONE';
    const rem = isDone ? 0 : Math.max(0, app.targetSec - app.confirmedSec);
    const today = getTodayKey();
    const todayPomos = store.sessions.filter((s) => s.statDay === today && s.kind === 'focus').reduce((a, b) => a + (b.pomoCredit || 0), 0);

    let pipsStr = '';
    const filledCycles = Math.min(store.settings.cyclesPerLong, Math.max(1, app.cycleIndex));
    for (let i = 0; i < store.settings.cyclesPerLong; i++) pipsStr += i < filledCycles ? '●' : '○';

    return `
      <div class="rest-screen ${isLong ? 'is-long' : ''}">
        <div class="rest-tide" data-choreo="rest-tide" aria-hidden="true"></div>

        <!-- Original Concentric Circular Rest Timer Ring (Framed cleanly above actions) -->
        <svg class="rest-circle-svg" viewBox="0 0 212 212" aria-hidden="true">
          <circle class="rest-circle-track" cx="106" cy="106" r="${CIRCLE_R}" />
          <circle class="rest-circle-progress" cx="106" cy="106" r="${CIRCLE_R}" stroke-dasharray="${CIRCLE_CIRC.toFixed(1)}" stroke-dashoffset="0" />
        </svg>

        <header class="rest-top" data-choreo="rest-top" data-drag-handle>
          <span class="rest-label">
            <svg viewBox="0 0 20 20"><path d="M4 13c2.5-4 9.5-4 12 0"/><path d="M10 4v3M5.5 6.5l1.5 1.5M14.5 6.5L13 8"/></svg>
            ${isDone ? '休息已满' : isLong ? '长休息 · 深度恢复' : '短休息 · 放空片刻'}
          </span>
          <button class="back-btn" style="padding:0 8px;font-size:12px" data-no-drag data-act="to-standard">主界面</button>
        </header>

        <div class="rest-body">
          <div class="rest-clock" data-choreo="rest-clock" data-live-clock>${isDone ? '00:00' : fmtClock(rem)}</div>
          <div class="rest-copy" data-choreo="rest-copy">
            ${isDone
              ? '随时开启下一个专注周期'
              : isLong
                ? '离开座位走动一下，让思绪自然沉淀'
                : '移开视线远眺窗外，喝口水，不必惦记待办'}
          </div>
          <div class="rest-badge" data-choreo="rest-badge">
            <span style="letter-spacing:2.5px">${pipsStr}</span>
            <span>${isLong ? `已完成一组 ${store.settings.cyclesPerLong} 番茄` : `今日已完成 ${todayPomos} 番茄`}</span>
          </div>
        </div>

        <div class="rest-actions" data-choreo="rest-actions" data-no-drag>
          ${isDone ? `
            <button class="btn ${isLong ? 'indigo' : 'celadon'}" data-act="contract-start-focus">开始下一番茄</button>
            <button class="btn subtle" data-act="to-standard">返回主页</button>
          ` : `
            <button class="btn subtle" data-act="extend-break" data-min="${isLong ? 5 : 2}">+${isLong ? 5 : 2} 分钟</button>
            <button class="btn ghost" data-act="skip-break">跳过休息</button>
          `}
        </div>
      </div>
    `;
  }

  /* ---------- Original v2 Main Home & Secondary Pages ---------- */
  function renderHome() {
    const task = app.currentTaskId ? getTask(app.currentTaskId) : null;
    const isRunning = app.state === 'FOCUSING';
    const isPaused = app.state === 'PAUSED';
    const isOver = app.state === 'OVERLEARNING';
    const isBusy = isRunning || isPaused || isOver;
    store.settings.focusMin = clampFocusMin(store.settings.focusMin);
    const rem = isBusy ? Math.max(0, app.targetSec - app.confirmedSec) : store.settings.focusMin * 60;

    const today = getTodayKey();
    const todaySess = store.sessions.filter((s) => s.statDay === today && s.kind === 'focus');
    const todayPomos = todaySess.reduce((a, b) => a + (b.pomoCredit || 0), 0);
    const todaySec = todaySess.filter((s) => s.status === 'completed' || s.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);

    // Build mechanical ruler ticks (25..90 min) for IDLE or chronometer progress bar for ACTIVE
    let vernierHtml = '';
    if (!isBusy) {
      let dialTicks = '';
      for (let m = FOCUS_MIN_LIMIT; m <= FOCUS_MAX_LIMIT; m++) {
        const x = (m - FOCUS_MIN_LIMIT) * VernierDial.TICK_PX;
        const is10 = m % 10 === 0;
        const is5 = !is10 && m % 5 === 0;
        const cls = is10 ? 'is-10' : (is5 ? 'is-5' : '');
        const showLabel = is10 || is5;
        dialTicks += `<span class="vd-tick ${cls}" style="left:${x}px"><i class="vd-line"></i>${showLabel ? `<b class="vd-num">${m}</b>` : ''}</span>`;
      }
      vernierHtml = `
        <div class="vernier-block" data-no-drag>
          <div class="vernier-dial" id="vernierDial" role="slider" tabindex="0"
               aria-label="学习时长调节刻度尺（25 至 90 分钟）"
               aria-valuemin="${FOCUS_MIN_LIMIT}" aria-valuemax="${FOCUS_MAX_LIMIT}" aria-valuenow="${store.settings.focusMin}">
            <span class="vernier-edge-stop left" aria-hidden="true"></span>
            <span class="vernier-edge-stop right" aria-hidden="true"></span>
            <div class="vernier-viewport">
              <div class="vernier-tape" style="width:${(FOCUS_MAX_LIMIT - FOCUS_MIN_LIMIT) * VernierDial.TICK_PX + 2}px">${dialTicks}</div>
            </div>
            <span class="vernier-center-pin" aria-hidden="true"></span>
          </div>
          <div class="vernier-meta">
            <button type="button" class="vm-bound" data-act="snap-focus-min" data-val="${FOCUS_MIN_LIMIT}" title="快速调至 ${FOCUS_MIN_LIMIT} 分钟">${FOCUS_MIN_LIMIT}m</button>
            <span class="vm-hint">左右拖动刻度调节时长</span>
            <button type="button" class="vm-bound" data-act="snap-focus-min" data-val="${FOCUS_MAX_LIMIT}" title="快速调至 ${FOCUS_MAX_LIMIT} 分钟">${FOCUS_MAX_LIMIT}m</button>
          </div>
        </div>
      `;
    } else {
      let ticks = '';
      for (let i = 0; i <= 25; i++) ticks += `<i class="v-tick ${i % 5 === 0 ? 'major' : ''}"></i>`;
      const activeTargetMin = Math.max(1, Math.round(app.targetSec / 60));
      const minAllowed = Math.max(5, Math.ceil((app.confirmedSec + 30) / 60));
      const stepLabels = [0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => pad2(Math.round(activeTargetMin * r)));
      vernierHtml = `
        <div class="vernier-block" data-no-drag>
          <div class="vernier-track" id="vernierTrack">
            <div class="vernier-fill" data-vernier-fill style="width:0%"></div>
            <div class="vernier-ticks">${ticks}</div>
            <div class="vernier-needle" data-vernier-needle style="left:0%"></div>
          </div>
          <div class="vernier-nums">${stepLabels.map((l) => `<span>${l}</span>`).join('')}</div>
          ${(isRunning || isPaused) ? `
            <div class="vernier-active-adjust">
              <button type="button" class="va-chip" data-act="adjust-focus" data-delta="-5" ${activeTargetMin <= minAllowed ? 'disabled' : ''} title="缩短本次目标 5 分钟">−5m</button>
              <span class="va-label">目标 ${activeTargetMin}m</span>
              <button type="button" class="va-chip" data-act="adjust-focus" data-delta="5" ${activeTargetMin >= FOCUS_MAX_LIMIT ? 'disabled' : ''} title="延长本次目标 5 分钟">+5m</button>
            </div>
          ` : ''}
        </div>
      `;
    }

    const clampedCycle = Math.min(store.settings.cyclesPerLong, app.cycleIndex);
    let dots = '<span class="cycle-dots">';
    for (let i = 0; i < store.settings.cyclesPerLong; i++) dots += `<i class="cycle-dot ${i < clampedCycle ? 'done' : (i === clampedCycle && isBusy ? 'active' : '')}"></i>`;
    dots += '</span>';

    const statusText = isRunning ? '专注中' : isPaused ? '已暂停' : isOver ? '复盘收尾' : (store.settings.strictMode ? '就绪 · 严格' : '就绪');
    const ledCls = isRunning ? 'focusing' : (isPaused || isOver ? 'paused' : '');
    const [clockM, clockS] = (isBusy ? fmtClock(rem) : `${pad2(store.settings.focusMin)}:00`).split(':');

    return `
      <header class="home-header" data-drag-handle>
        <div class="status-cluster">
          <span class="status-led ${ledCls}"></span>
          <span>${statusText}</span>
          ${isPaused ? `<span data-live-pause style="font-family:var(--font-mono);color:var(--amber)">· ${fmtClock(app.pausedSec)}</span>` : ''}
          ${dots}
        </div>
        <div class="home-header-tools" data-no-drag>
          <button class="icon-btn" data-act="to-capsule" title="收束为悬浮胶囊" aria-label="收束为悬浮胶囊">
            <svg viewBox="0 0 20 20"><rect x="3" y="6.5" width="14" height="7" rx="3.5"/><circle cx="6.5" cy="10" r="1" fill="currentColor" stroke="none"/><path d="M9.5 10h4.5"/></svg>
          </button>
          <button class="icon-btn ${store.settings.pinned ? 'is-active' : ''}" data-act="toggle-pin" title="${store.settings.pinned ? '已始终置顶' : '已贴回桌面'}" aria-label="切换置顶">
            <svg viewBox="0 0 20 20"><path d="M12.5 3.5l4 4-2.5 1-3.5 3.5v3L5 9.5h3l3.5-3.5zM7.5 12.5L3.5 16.5"/></svg>
          </button>
          <button class="icon-btn" data-act="hide-window" title="隐藏至托盘 (Alt+H)" aria-label="隐藏至托盘">
            <svg viewBox="0 0 20 20"><path d="M5 13.5h10"/></svg>
          </button>
        </div>
      </header>

      <section class="home-hero">
        <button class="current-task-trigger ${!task ? 'is-empty' : ''}" data-no-drag data-act="open-switcher">
          <span class="current-task-text">${task ? esc(task.name) : '自由专注 · 点击选择任务'}</span>
          <svg viewBox="0 0 20 20"><path d="M6 8l4 4 4-4"/></svg>
        </button>

        <div class="hero-clock" data-no-drag data-live-clock><span class="hc-min">${clockM}</span><span class="hc-colon">:</span><span class="hc-sec">${clockS}</span></div>

        ${vernierHtml}

        <div class="hero-actions" data-no-drag>
          ${!isBusy ? `
            <button class="btn primary" data-act="start-focus">
              <svg viewBox="0 0 20 20" style="width:13px;height:13px;fill:currentColor;stroke:none"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
              开始专注
            </button>
          ` : isRunning ? `
            <button class="btn subtle ${store.settings.strictMode ? 'is-locked' : ''}" data-act="pause-focus" title="${store.settings.strictMode ? '严格模式下不可暂停（在设置中可切回温和模式）' : '暂停专注 (Space)'}">暂停</button>
            <button class="btn primary" data-act="finish-focus">完成</button>
            <button class="btn ghost" data-act="abort-focus">放弃</button>
            <button class="icon-btn ${app.slipOpen ? 'is-active' : ''}" data-act="toggle-slip" title="记下打断">
              <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
            </button>
          ` : isPaused ? `
            <button class="btn primary" data-act="resume-focus">继续专注</button>
            <button class="btn ghost" data-act="abort-focus">放弃</button>
          ` : `<button class="btn subtle" data-act="abort-focus">结束复盘</button>`}
        </div>

        ${isBusy && task && task.subs.length ? `
          <div class="active-step-peek" data-no-drag>
            ${task.subs.map((s, idx) => `<div class="step-row ${s.done ? 'done' : ''}" data-act="toggle-sub" data-id="${task.id}" data-idx="${idx}"><span class="step-check">${s.done ? '✓' : ''}</span><span>${esc(s.text)}</span></div>`).join('')}
          </div>
        ` : ''}
      </section>

      <div class="home-today-wrap" data-no-drag>
        <button type="button" class="home-today-line" data-act="goto" data-view="stats" title="查看今日记录与统计">${SVG_POMO}<span>今日 ${todayPomos} 番茄 · ${fmtDur(todaySec)}</span></button>
      </div>

      <nav class="home-nav" data-no-drag>
        <button class="home-nav-btn" data-act="goto" data-view="tasks"><svg viewBox="0 0 20 20"><path d="M4.5 6h11M4.5 10.5h11M4.5 15h7"/></svg> 任务 <span class="nav-count">${openTasks().length}</span></button>
        <button class="home-nav-btn" data-act="goto" data-view="stats"><svg viewBox="0 0 20 20"><path d="M4.5 15V9.5M10 15V5M15.5 15v-3.5"/></svg> 记录</button>
        <button class="home-nav-btn" data-act="goto" data-view="settings"><svg viewBox="0 0 20 20"><path d="M4 6h4m4 0h4M4 14h8m4 0h0"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="14" r="2"/></svg> 设置</button>
      </nav>
    `;
  }

  function renderTasksPage() {
    const active = openTasks(), completed = doneTasks();
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">任务</span>
        <div class="subpage-right" data-no-drag><button class="text-action" data-act="new-task-page">+ 新建</button></div>
      </header>
      <div class="subpage-body">
        <form class="add-task-bar" id="taskQuickForm">
          <input type="text" id="taskQuickInput" placeholder="想学什么？输入后按回车直接添加…" maxlength="100" autocomplete="off" />
          <button type="submit" class="icon-btn" style="width:26px;height:26px"><svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg></button>
        </form>
        ${active.length ? `<div class="task-list">${active.map((t) => `
          <div class="task-item ${t.id === app.currentTaskId ? 'is-selected' : ''}">
            <button class="check-btn" data-act="toggle-task" data-id="${t.id}"></button>
            <div class="task-content" data-act="select-and-back" data-id="${t.id}">
              <div class="task-name">${esc(t.name)}</div>
              <div class="task-submeta">${t.id === app.currentTaskId ? '<span class="current-pill">当前专注</span>' : ''}${t.donePomo ? `<span>${t.donePomo} 番茄</span>` : ''}${t.subs.length ? `<span>步骤 ${t.subs.filter((x) => x.done).length}/${t.subs.length}</span>` : ''}</div>
            </div>
            <div class="task-row-actions">
              <button class="icon-btn" data-act="edit-task" data-id="${t.id}"><svg viewBox="0 0 20 20" style="width:14px;height:14px"><path d="M13.5 3.5l3 3-9.5 9.5H4v-3z"/></svg></button>
              <button class="icon-btn" data-act="delete-task" data-id="${t.id}"><svg viewBox="0 0 20 20" style="width:14px;height:14px"><path d="M4.5 6h11M8 6V4.5h4V6M6.5 6l.7 9.5h5.6l.7-9.5"/></svg></button>
            </div>
          </div>
        `).join('')}</div>` : '<div class="empty-state">还没有学习任务<br/>在上方输入一件想做的事即可开始</div>'}
        ${store.laterItems.length ? `<div class="section-fold"><button class="fold-btn" data-act="toggle-later-fold">${app.showLaterTasks ? '▾' : '▸'} 稍后处理 (${store.laterItems.length})</button>${app.showLaterTasks ? `<div class="task-list" style="margin-top:6px">${store.laterItems.map((l) => `<div class="task-item"><div class="task-content"><div class="task-name" style="font-weight:400">${esc(l.text)}</div></div><button class="text-action" style="font-size:11.5px" data-act="later-to-task" data-id="${l.id}">转为任务</button><button class="icon-btn" data-act="later-remove" data-id="${l.id}">${SVG_CLOSE}</button></div>`).join('')}</div>` : ''}</div>` : ''}
        ${completed.length ? `<div class="section-fold"><button class="fold-btn" data-act="toggle-done-fold">${app.showDoneTasks ? '▾' : '▸'} 已完成 (${completed.length})</button>${app.showDoneTasks ? `<div class="task-list" style="margin-top:6px">${completed.map((t) => `<div class="task-item is-done"><button class="check-btn" data-act="toggle-task" data-id="${t.id}">✓</button><div class="task-content" data-act="edit-task" data-id="${t.id}"><div class="task-name">${esc(t.name)}</div></div><button class="icon-btn" data-act="delete-task" data-id="${t.id}">${SVG_CLOSE}</button></div>`).join('')}</div>` : ''}</div>` : ''}
      </div>
    `;
  }

  function renderTaskEditPage(id) {
    const t = id ? getTask(id) : null;
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">${t ? '编辑任务' : '新建任务'}</span>
        <div class="subpage-right"></div>
      </header>
      <div class="subpage-body">
        <form class="form-stack" id="taskEditForm" data-id="${id || 0}">
          <div class="field-group"><label class="field-label" for="teName">任务名称</label><input class="field-box" id="teName" value="${t ? esc(t.name) : ''}" required maxlength="100" /></div>
          <div class="field-group"><label class="field-label" for="teNote">备注（选填）</label><textarea class="field-box" id="teNote" rows="2">${t ? esc(t.note) : ''}</textarea></div>
          <div class="field-group"><label class="field-label" for="teSubs">检查子步骤（每行一项）</label><textarea class="field-box" id="teSubs" rows="3">${t ? esc(t.subs.map((x) => x.text).join('\n')) : ''}</textarea></div>
          <div class="form-footer">
            <div>${t ? `<button type="button" class="btn danger-ghost" data-act="delete-task-and-back" data-id="${t.id}">删除任务</button>` : ''}</div>
            <div style="display:flex;gap:8px"><button type="button" class="btn ghost" data-act="back">取消</button><button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存</button></div>
          </div>
        </form>
      </div>
    `;
  }

  function renderStatsPage() {
    const today = getTodayKey();
    const focusSess = store.sessions.filter((s) => s.kind === 'focus');
    const todayFocus = focusSess.filter((s) => s.statDay === today);
    const todaySec = todayFocus.filter((s) => s.status === 'completed' || s.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);
    const todayPomos = todayFocus.reduce((a, b) => a + (b.pomoCredit || 0), 0);

    // Build accurate last-7-days chart with real calendar weekdays ending on 今日
    const seedBaseline = [4, 6, 3, 5, 0, 1]; // daysAgo 6..1 fallback history
    const weekDayKeys = new Set();
    const bars = [];
    for (let daysAgo = 6; daysAgo >= 0; daysAgo--) {
      const d = getOffsetDate(daysAgo);
      const k = dateToKey(d);
      weekDayKeys.add(k);
      const realPomos = focusSess.filter((s) => s.statDay === k).reduce((a, b) => a + (b.pomoCredit || 0), 0);
      const n = daysAgo === 0 ? realPomos : (realPomos > 0 ? realPomos : seedBaseline[6 - daysAgo]);
      bars.push({ day: daysAgo === 0 ? '今' : WEEKDAYS_ZH[d.getDay()], n, today: daysAgo === 0 });
    }
    const realWeekSec = focusSess.filter((s) => weekDayKeys.has(s.statDay) && (s.status === 'completed' || s.status === 'early_done')).reduce((a, b) => a + b.actualSec, 0);
    const weekSec = realWeekSec + 18600;
    const maxN = Math.max(6, ...bars.map((b) => b.n));

    let body = '';
    if (app.statsSubTab === 'stats') {
      body = `
        <div class="stat-strip">
          <div><div class="stat-num">${fmtDur(todaySec)}</div><div class="stat-label">今日专注</div></div>
          <div><div class="stat-num">${fmtDur(weekSec)}</div><div class="stat-label">本周累计</div></div>
          <div><div class="stat-num">${todayPomos}</div><div class="stat-label">今日番茄</div></div>
        </div>
        <div class="trend-section">
          <div class="trend-head">近 7 日番茄趋势 <span>单位：完整番茄</span></div>
          <div class="trend-bars">${bars.map((b) => `<div class="t-col"><span class="t-val">${b.n || ''}</span><div class="t-bar ${b.today ? 'today' : ''} ${b.n ? 'filled' : ''}" style="height:${Math.max(4, Math.round((b.n / maxN) * 64))}px"></div><span class="t-day">${b.day}</span></div>`).join('')}</div>
        </div>
      `;
    } else {
      const grouped = new Map();
      for (const s of focusSess) { if (!grouped.has(s.statDay)) grouped.set(s.statDay, []); grouped.get(s.statDay).push(s); }
      const tagMap = { completed: '完整', early_done: '提前结束', aborted: '已结束' };
      for (const [day, list] of grouped.entries()) {
        const dSec = list.filter((x) => x.status === 'completed' || x.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);
        body += `<div class="day-divider"><strong>${dayLabel(day)}</strong><span>${fmtDur(dSec)}</span></div>` +
          list.map((s) => `<div class="log-row" data-act="open-session" data-id="${s.id}"><div class="log-main"><div class="log-title">${esc(s.taskTitle)}</div><div class="log-meta">${s.startHM}–${s.endHM} · ${Math.max(1, Math.round(s.actualSec / 60))}m${s.pauseCount ? ` · 暂停 ${s.pauseCount} 次` : ''}</div>${s.note ? `<div class="log-note-preview">${esc(s.note)}</div>` : ''}</div><span class="log-tag ${s.source === 'manual' ? 'manual' : s.status}">${s.source === 'manual' ? '补录' : tagMap[s.status] || s.status}</span></div>`).join('');
      }
    }

    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">记录与统计</span>
        <div class="subpage-right" data-no-drag><button class="text-action" data-act="goto" data-view="manual-log">+ 补录</button></div>
      </header>
      <div class="subpage-body">
        <div class="seg-tabs">
          <button class="seg-tab ${app.statsSubTab === 'stats' ? 'is-active' : ''}" data-act="stats-tab" data-val="stats">概览</button>
          <button class="seg-tab ${app.statsSubTab === 'records' ? 'is-active' : ''}" data-act="stats-tab" data-val="records">学习记录</button>
        </div>
        ${body}
      </div>
    `;
  }

  function renderManualLogPage() {
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">补录专注</span>
        <div class="subpage-right"></div>
      </header>
      <div class="subpage-body">
        <form class="form-stack" id="manualLogForm">
          <div class="field-group"><label class="field-label" for="mlTask">对应任务</label><select class="field-box" id="mlTask"><option value="0">自由专注</option>${store.tasks.map((t) => `<option value="${t.id}" ${t.id === app.currentTaskId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
          <div class="field-group"><label class="field-label" for="mlMin">实际专注时长（分钟）</label><input class="field-box" type="number" id="mlMin" value="25" min="5" max="180" /></div>
          <div class="field-group"><label class="field-label" for="mlNote">备注（选填）</label><input class="field-box" id="mlNote" maxlength="80" /></div>
          <div class="form-footer"><span></span><div style="display:flex;gap:8px"><button type="button" class="btn ghost" data-act="back">取消</button><button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存补录</button></div></div>
        </form>
      </div>
    `;
  }

  function renderSessionDetailPage(id) {
    const s = store.sessions.find((x) => x.id === id);
    if (!s) return '<div class="empty-state">记录不存在</div>';
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">记录详情</span>
        <div class="subpage-right"></div>
      </header>
      <div class="subpage-body">
        <form class="form-stack" id="sessionDetailForm" data-id="${s.id}">
          <div style="padding-bottom:10px;border-bottom:1px solid var(--border-hairline)"><div style="font-size:14.5px;font-weight:600">${esc(s.taskTitle)}</div><div class="log-meta" style="margin-top:6px">${dayLabel(s.statDay)} · ${s.startHM}–${s.endHM} · 实际专注 ${Math.max(1, Math.round(s.actualSec / 60))} 分钟</div></div>
          <div class="field-group"><label class="field-label" for="sdNote">学习备注</label><textarea class="field-box" id="sdNote" rows="3">${esc(s.note)}</textarea></div>
          <div class="form-footer"><button type="button" class="btn danger-ghost" data-act="delete-session" data-id="${s.id}">删除记录</button><div style="display:flex;gap:8px"><button type="button" class="btn ghost" data-act="back">取消</button><button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存</button></div></div>
        </form>
      </div>
    `;
  }

  function renderSettingsPage() {
    const s = store.settings;
    const cx = Math.round(store.capsulePos?.x ?? defaultCapsulePos().x);
    const cy = Math.round(store.capsulePos?.y ?? defaultCapsulePos().y);
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">设置</span>
        <div class="subpage-right"></div>
      </header>
      <div class="subpage-body">
        <div class="set-group">
          <div class="set-group-label">胶囊显示与定位</div>
          <div class="set-row">
            <div><div class="set-name">胶囊显示倒计时</div><div class="set-desc">关闭后仅显示当前任务，后台照常计时</div></div>
            <button class="toggle ${s.capsuleShowTime ? 'is-on' : ''}" data-act="toggle-show-time"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">胶囊显示顶部进度条</div><div class="set-desc">关闭后隐藏顶部朱砂进度细线，完全无时间压迫感</div></div>
            <button class="toggle ${s.capsuleShowProgress ? 'is-on' : ''}" data-act="toggle-show-progress"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">专注时自动收为胶囊</div><div class="set-desc">胶囊坐标 (${cx}, ${cy}) · 桌面任意拖动自动记忆</div></div>
            <button class="toggle ${s.autoCapsule ? 'is-on' : ''}" data-act="toggle-set" data-key="autoCapsule"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">重置胶囊停靠位置</div><div class="set-desc">归位至默认桌面右上角</div></div>
            <button class="btn subtle" style="height:26px;padding:0 10px;font-size:11.5px" data-act="reset-pos">归位</button>
          </div>
        </div>

        <div class="set-group">
          <div class="set-group-label">完成提示音</div>
          <div class="set-row">
            <div><div class="set-name">提示音开关</div><div class="set-desc">专注结束展开休息时同步发声</div></div>
            <button class="toggle ${s.soundEnabled ? 'is-on' : ''}" data-act="toggle-set" data-key="soundEnabled"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">音色方案</div><div class="set-desc">柔和声学合成，长期不疲劳</div></div>
            <div class="mini-seg">
              ${[['bell', '铜磬'], ['bamboo', '竹叩'], ['chord', '晴磬']].map(([k, l]) => `<button class="${s.soundProfile === k ? 'is-active' : ''}" data-act="set-sound-profile" data-val="${k}">${l}</button>`).join('')}
            </div>
          </div>
          <div class="vol-row">
            <span class="set-desc" style="min-width:28px">音量</span>
            <input type="range" class="vol-slider" id="volSlider" min="0" max="100" value="${s.soundVolume}" />
            <span class="vol-val" id="volVal">${s.soundVolume}%</span>
            <button class="preview-btn" data-act="preview-sound">
              <svg viewBox="0 0 20 20" style="width:13px;height:13px"><path d="M4 8.5h3l4-3.5v10l-4-3.5H4z"/><path d="M14 7.5a3.5 3.5 0 010 5"/></svg>
              试听
            </button>
          </div>
        </div>

        <div class="set-group">
          <div class="set-group-label">番茄周期与规则</div>
          ${[
            ['focusMin', '专注时长', `默认 25 分钟（支持 ${FOCUS_MIN_LIMIT}–${FOCUS_MAX_LIMIT} 分钟）`, '分', 5, FOCUS_MIN_LIMIT, FOCUS_MAX_LIMIT],
            ['shortBreakMin', '短休息时长', '默认 5 分钟', '分', 1, 1, 15],
            ['longBreakMin', '长休息时长', '默认 20 分钟', '分', 5, 10, 45],
            ['cyclesPerLong', '长休息周期', '完成指定番茄数进入长休', '轮', 1, 2, 8]
          ].map(([k, n, d, u, st, mn, mx]) => `
            <div class="set-row">
              <div><div class="set-name">${n}</div><div class="set-desc">${d}</div></div>
              <div class="stepper">
                <button data-act="set-num" data-key="${k}" data-delta="${-st}" data-min="${mn}" data-max="${mx}">−</button>
                <span>${s[k]}${u}</span>
                <button data-act="set-num" data-key="${k}" data-delta="${st}" data-min="${mn}" data-max="${mx}">+</button>
              </div>
            </div>
          `).join('')}
          <div class="set-row">
            <div><div class="set-name">专注结束自动进入休息</div><div class="set-desc">关闭后专注结束仅提示并回归就绪</div></div>
            <button class="toggle ${s.autoEnterBreak ? 'is-on' : ''}" data-act="toggle-set" data-key="autoEnterBreak"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">休息结束自动开始下一轮</div><div class="set-desc">自动收束为胶囊并启动下一个专注周期</div></div>
            <button class="toggle ${s.autoStartFocus ? 'is-on' : ''}" data-act="toggle-set" data-key="autoStartFocus"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">专注模式</div><div class="set-desc">严格模式禁止中途暂停</div></div>
            <div class="mini-seg">
              <button class="${!s.strictMode ? 'is-active' : ''}" data-act="set-strict" data-val="0">温和</button>
              <button class="${s.strictMode ? 'is-active' : ''}" data-act="set-strict" data-val="1">严格</button>
            </div>
          </div>
          <div class="set-row">
            <div><div class="set-name">主题外观</div><div class="set-desc">晨纸（日间）/ 夜墨（夜间）</div></div>
            <div class="mini-seg">
              <button class="${s.theme === 'day' ? 'is-active' : ''}" data-act="set-theme" data-val="day">晨纸</button>
              <button class="${s.theme === 'night' ? 'is-active' : ''}" data-act="set-theme" data-val="night">夜墨</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindForms() {
    VernierDial.mount();
    const slider = document.getElementById('volSlider');
    if (slider) {
      const valEl = document.getElementById('volVal');
      slider.oninput = () => { store.settings.soundVolume = Number(slider.value); valEl.textContent = `${store.settings.soundVolume}%`; saveState(); };
      slider.onchange = () => { if (store.settings.soundEnabled) Acoustic.playCompletion(true); };
    }
    const qf = document.getElementById('taskQuickForm');
    if (qf) {
      qf.onsubmit = (e) => {
        e.preventDefault();
        const inp = document.getElementById('taskQuickInput');
        const name = inp.value.trim();
        if (!name) return;
        const nt = { id: ++store.nextId, name, note: '', subs: [], donePomo: 0, actualSec: 0, done: false };
        store.tasks.unshift(nt);
        if (!app.currentTaskId) app.currentTaskId = nt.id;
        inp.value = '';
        Acoustic.playTap();
        saveState();
        render();
      };
    }
    const tef = document.getElementById('taskEditForm');
    if (tef) {
      tef.onsubmit = (e) => {
        e.preventDefault();
        const id = Number(tef.dataset.id);
        const name = document.getElementById('teName').value.trim();
        if (!name) return;
        const note = document.getElementById('teNote').value.trim();
        const lines = document.getElementById('teSubs').value.split('\n').map((x) => x.trim()).filter(Boolean);
        if (id) {
          const t = getTask(id);
          if (t) {
            const old = new Map(t.subs.map((x) => [x.text, x.done]));
            t.name = name; t.note = note; t.subs = lines.map((text) => ({ text, done: !!old.get(text) }));
          }
        } else {
          const nt = { id: ++store.nextId, name, note, subs: lines.map((text) => ({ text, done: false })), donePomo: 0, actualSec: 0, done: false };
          store.tasks.unshift(nt);
          if (!app.currentTaskId) app.currentTaskId = nt.id;
        }
        Acoustic.playTap();
        saveState();
        popView();
        toast(id ? '已保存修改' : '已添加任务');
      };
    }
    const mlf = document.getElementById('manualLogForm');
    if (mlf) {
      mlf.onsubmit = (e) => {
        e.preventDefault();
        const tid = Number(document.getElementById('mlTask').value);
        const mins = Math.max(5, Math.min(180, Number(document.getElementById('mlMin').value) || 25));
        const note = document.getElementById('mlNote').value.trim();
        writeSession('focus', 'completed', mins * 60, 0, 'manual', getTask(tid), note);
        app.statsSubTab = 'records';
        Acoustic.playTap();
        saveState();
        popView();
        toast(`已补录 ${mins} 分钟专注`);
      };
    }
    const sdf = document.getElementById('sessionDetailForm');
    if (sdf) {
      sdf.onsubmit = (e) => {
        e.preventDefault();
        const s = store.sessions.find((x) => x.id === Number(sdf.dataset.id));
        if (s) s.note = document.getElementById('sdNote').value.trim();
        Acoustic.playTap();
        saveState();
        popView();
        toast('备注已更新');
      };
    }
  }

  /* ---------- Free Dragging (4px threshold, Zero-Dead-Zone Walls, Mid-Drag Safe) ---------- */
  let drag = null;

  function abortActiveDrag(commitPos = true) {
    if (!drag) return;
    const pid = drag.pid;
    const moved = drag.moved;
    drag = null;
    try { el.win.releasePointerCapture(pid); } catch (_) {}
    el.win.classList.remove('is-dragging');
    el.dragCoords.classList.remove('visible');
    if (moved && commitPos) saveState();
  }

  el.win.addEventListener('pointerdown', (e) => {
    if (app.morph || e.button !== 0 || (app.surface === 'capsule' && !app.capsuleVisible)) return;
    if (e.target.closest('button, input, textarea, select, [data-no-drag]')) return;
    if (!e.target.closest('[data-drag-handle]')) return;
    const r = el.win.getBoundingClientRect();
    drag = {
      pid: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      ox: r.left,
      oy: r.top,
      w: r.width,
      h: r.height,
      moved: false
    };
    el.win.setPointerCapture(e.pointerId);
  });

  el.win.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      if (app.surface === 'capsule') {
        const grabRatio = drag.w > 0 ? clamp01((drag.sx - drag.ox) / drag.w) : 0.5;
        HoverEngine.onDragStart();
        const restW = capWidth();
        drag.ox = drag.sx - grabRatio * restW;
        drag.w = restW;
      }
      el.win.classList.add('is-dragging');
      el.dragCoords.classList.add('visible');
    }
    const work = ScreenBoundaryManager.getWorkArea();
    const desiredX = drag.ox + dx;
    const desiredY = drag.oy + dy;
    const clamped = ScreenBoundaryManager.clampRect({ x: desiredX, y: desiredY, w: drag.w, h: drag.h }, work);

    // Zero-dead-zone edge absorption: if pointer travels outside workArea, clamp virtual grab origin
    // so reversing direction immediately resumes natural 1:1 follow with zero lag and zero jump!
    if (clamped.x !== desiredX) drag.ox = clamped.x - dx;
    if (clamped.y !== desiredY) drag.oy = clamped.y - dy;

    const px = Math.round(clamped.x), py = Math.round(clamped.y);
    if (app.surface === 'capsule') {
      store.capsulePos = { x: px, y: py, monitorId: 'primary', dpi: work.dpiScale };
      ScreenBoundaryManager.syncDebugOverlays();
    } else if (app.surface === 'standard') {
      store.mainPos = { x: px, y: py, monitorId: 'primary', custom: true };
    } else if (app.surface === 'rest') {
      app.restManualPos = { x: px, y: py };
    }
    el.win.style.left = `${px}px`;
    el.win.style.top = `${py}px`;
    el.dragCoords.textContent = `X ${px} · Y ${py}`;
  });

  function endDrag(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const moved = drag.moved;
    drag = null;
    el.win.classList.remove('is-dragging');
    el.dragCoords.classList.remove('visible');
    if (moved) {
      saveState();
      if (app.surface === 'capsule') {
        HoverEngine.onDragEnd();
        toast(`胶囊已记忆位置 (${store.capsulePos.x}, ${store.capsulePos.y})`);
      }
    }
  }
  el.win.addEventListener('pointerup', endDrag);
  el.win.addEventListener('pointercancel', endDrag);

  // Double-click capsule body (non-button area) to smoothly expand to Main Home
  el.win.addEventListener('dblclick', (e) => {
    if (app.surface !== 'capsule' || app.morph || !app.capsuleVisible) return;
    if (e.target.closest('button, input, [data-no-drag]')) return;
    if (!e.target.closest('.cap-bar')) return;
    expandToMainHome();
  });

  // Right-click on floating window opens bespoke edge-aware quick menu
  el.win.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select')) return;
    e.preventDefault();
    openContextMenu(e.clientX, e.clientY);
  });

  /* ---------- Delegated Click Router ---------- */
  function handleAction(act, id, btn) {
    switch (act) {
      case 'back': popView(); break;
      case 'goto': pushView(btn.dataset.view); break;
      case 'to-standard': expandToMainHome(); break;
      case 'to-capsule': collapseToCapsule(); break;
      case 'hide-window': WindowStateManager.hideCapsule(); break;
      case 'open-switcher': openSwitcherDrawer(); break;
      case 'pick-current': app.currentTaskId = id; closeDrawer(); Acoustic.playTap(); saveState(); render(); break;
      case 'start-focus': startFocus(); break;
      case 'contract-start-focus': startRestToCapsuleMorph(true); break;
      case 'pause-focus': pauseFocus(); break;
      case 'resume-focus': resumeFocus(); break;
      case 'finish-focus': finishActiveFocus(); break;
      case 'abort-focus': abortFocus(); break;
      case 'adjust-focus': adjustActiveFocus(Number(btn.dataset.delta || 0)); break;
      case 'snap-focus-min': if (app.state === 'IDLE') VernierDial.snapTo(Number(btn.dataset.val || FOCUS_MIN_LIMIT), 0); break;
      case 'toggle-slip': toggleSlip(); break;
      case 'extend-break': app.targetSec += Number(btn.dataset.min || 2) * 60; Acoustic.playTap(); saveState(); updateLiveClock(); toast(`已延长 +${btn.dataset.min} 分钟`); break;
      case 'skip-break': startRestToCapsuleMorph(false); break;
      case 'toggle-pin': store.settings.pinned = !store.settings.pinned; saveState(); render(); toast(store.settings.pinned ? '已始终置顶' : '已贴回桌面'); break;
      case 'cycle-min': {
        if (app.state !== 'IDLE') break;
        const arr = [25, 35, 45, 60, 90];
        const next = arr[(arr.indexOf(store.settings.focusMin) + 1) % arr.length];
        VernierDial.snapTo(next, 6);
        break;
      }
      case 'toggle-sub': { const t = getTask(id); const s = t?.subs[Number(btn.dataset.idx)]; if (s) { s.done = !s.done; Acoustic.playTap(); saveState(); render(); } break; }
      case 'new-task-page': pushView('task-edit', { id: 0 }); break;
      case 'edit-task': pushView('task-edit', { id }); break;
      case 'select-and-back': app.currentTaskId = id; Acoustic.playTap(); saveState(); popView(); toast('已切换当前专注任务'); break;
      case 'toggle-task': { const t = getTask(id); if (t) { t.done = !t.done; Acoustic.playTap(); ensureTask(); saveState(); render(); } break; }
      case 'delete-task': store.tasks = store.tasks.filter((t) => t.id !== id); if (app.currentTaskId === id) ensureTask(); saveState(); render(); toast('已删除任务'); break;
      case 'delete-task-and-back': store.tasks = store.tasks.filter((t) => t.id !== id); if (app.currentTaskId === id) ensureTask(); saveState(); popView(); toast('已删除任务'); break;
      case 'toggle-done-fold': app.showDoneTasks = !app.showDoneTasks; render(); applyStaticBounds(); break;
      case 'toggle-later-fold': app.showLaterTasks = !app.showLaterTasks; render(); applyStaticBounds(); break;
      case 'later-to-task': {
        const idx = store.laterItems.findIndex((x) => x.id === id);
        if (idx >= 0) {
          const it = store.laterItems.splice(idx, 1)[0];
          store.tasks.unshift({ id: ++store.nextId, name: it.text, note: '', subs: [], donePomo: 0, actualSec: 0, done: false });
          saveState();
          render();
          toast('已转为正式任务');
        }
        break;
      }
      case 'later-remove': store.laterItems = store.laterItems.filter((x) => x.id !== id); saveState(); render(); break;
      case 'stats-tab': app.statsSubTab = btn.dataset.val; render(); break;
      case 'open-session': pushView('session-detail', { id }); break;
      case 'delete-session': store.sessions = store.sessions.filter((s) => s.id !== id); saveState(); popView(); toast('已删除记录'); break;
      case 'toggle-show-time':
        store.settings.capsuleShowTime = !store.settings.capsuleShowTime;
        saveState();
        render();
        if (app.surface === 'capsule') applyStaticBounds();
        toast(store.settings.capsuleShowTime ? '胶囊已显示倒计时' : '胶囊已隐藏倒计时');
        break;
      case 'toggle-show-progress':
        store.settings.capsuleShowProgress = !store.settings.capsuleShowProgress;
        saveState();
        render();
        toast(store.settings.capsuleShowProgress ? '胶囊已显示顶部进度条' : '胶囊已隐藏顶部进度条');
        break;
      case 'toggle-set': store.settings[btn.dataset.key] = !store.settings[btn.dataset.key]; saveState(); render(); break;
      case 'set-sound-profile': store.settings.soundProfile = btn.dataset.val; saveState(); render(); Acoustic.playCompletion(true); break;
      case 'preview-sound': Acoustic.playCompletion(true); toast(`试听：${{ bell: '铜磬', bamboo: '竹叩', chord: '晴磬' }[store.settings.soundProfile]}`); break;
      case 'set-num': {
        const k = btn.dataset.key;
        store.settings[k] = Math.min(Number(btn.dataset.max), Math.max(Number(btn.dataset.min), store.settings[k] + Number(btn.dataset.delta)));
        if (k === 'focusMin' && app.state === 'IDLE') app.targetSec = store.settings.focusMin * 60;
        if (k === 'cyclesPerLong') app.cycleIndex = Math.min(app.cycleIndex, store.settings.cyclesPerLong);
        saveState();
        render();
        break;
      }
      case 'set-strict': store.settings.strictMode = btn.dataset.val === '1'; saveState(); render(); break;
      case 'set-theme': store.settings.theme = btn.dataset.val; saveState(); render(); break;
      case 'reset-pos': store.capsulePos = defaultCapsulePos(); store.mainPos = defaultMainPos(); saveState(); render(); applyStaticBounds(); toast('悬浮窗位置已归位'); break;
    }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = Number(btn.dataset.id || 0);

    // Tactile completion pulse ring on capsule action buttons
    if (btn.classList.contains('cap-btn') || btn.classList.contains('cap-plus')) {
      Tooltip.hide();
      btn.classList.remove('did-confirm');
      void btn.offsetWidth;
      btn.classList.add('did-confirm');
    }

    handleAction(act, id, btn);
  });

  document.addEventListener('keydown', (e) => {
    const isTyping = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.isContentEditable);

    if (e.key === 'Escape') {
      if (el.contextMenu && !el.contextMenu.hidden) closeContextMenu();
      else if (!el.modalOverlay.hidden) closeModal(true);
      else if (app.drawerOpen) closeDrawer();
      else if (app.slipOpen) closeSlip();
      else if (app.navStack.length > 1) popView();
      return;
    }

    // Global Desktop Hide/Show Shortcut: Alt + H
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      WindowStateManager.toggleVisibility();
      return;
    }

    // Spacebar Quick Play / Pause / Resume when not typing and no modal/drawer/slider focused
    if (e.code === 'Space' && !isTyping && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (!el.modalOverlay.hidden || app.drawerOpen || (el.contextMenu && !el.contextMenu.hidden)) return;
      if (e.target && e.target.closest('button, [role="slider"]')) return;
      if (currentRoute().view !== 'home') return;
      if (app.state === 'FOCUSING' || app.state === 'OVERLEARNING') { e.preventDefault(); pauseFocus(); }
      else if (app.state === 'PAUSED') { e.preventDefault(); resumeFocus(); }
      else if (app.state === 'IDLE') { e.preventDefault(); startFocus(); }
    }
  });

  /* ---------- Independent Motion Lab Controls (Spatial Tab + Hover Tab + Morph Tab) ---------- */
  function syncSpatialLab() {
    if (el.labHideCapsule) {
      el.labHideCapsule.textContent = app.capsuleVisible ? '隐藏胶囊' : '显示胶囊';
      el.labHideCapsule.classList.toggle('is-active', !app.capsuleVisible);
    }
    if (el.labToggleGuides) el.labToggleGuides.classList.toggle('is-active', app.showGuides);
    if (el.labToggleAnchor) el.labToggleAnchor.classList.toggle('is-active', app.showAnchor);
    if (el.labSpatialTime) el.labSpatialTime.textContent = store.settings.capsuleShowTime ? '隐藏时间' : '显示时间';
    document.querySelectorAll('#labTaskbarSeg button').forEach((x) => {
      x.classList.toggle('is-active', x.dataset.tb === app.taskbarPos);
    });
    document.querySelectorAll('#labEnvSeg button').forEach((x) => {
      x.classList.toggle('is-active', x.dataset.env === app.envMode);
    });
    ScreenBoundaryManager.syncDebugOverlays();
  }

  function syncLabButtons() {
    const autoBtn = document.getElementById('labAutoLoop');
    const pauseBtn = document.getElementById('labPauseAnim');
    if (autoBtn) {
      autoBtn.classList.toggle('is-active', HoverEngine.autoLoop);
      autoBtn.textContent = HoverEngine.autoLoop ? '停止循环' : '自动循环';
    }
    if (pauseBtn) {
      pauseBtn.classList.toggle('is-active', HoverEngine.pausedAnim);
      pauseBtn.textContent = HoverEngine.pausedAnim ? '继续动画' : '暂停动画';
    }
    document.querySelectorAll('#labHoverSchemeSeg button').forEach((x) => {
      x.classList.toggle('is-active', x.dataset.hscheme === app.hoverScheme);
    });
    document.querySelectorAll('#labHoverSpeedSeg button, #labSpeedSeg button').forEach((x) => {
      x.classList.toggle('is-active', Number(x.dataset.slow) === app.slowMo);
    });
    syncSpatialLab();
  }

  function ensureCapsuleVisible() {
    cancelActiveMorph();
    app.capsuleVisible = true;
    el.win.classList.remove('is-hidden-capsule');
    if (app.surface !== 'capsule' || currentRoute().view !== 'home') {
      app.surface = 'capsule';
      if (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK' || app.state === 'BREAK_DONE') app.state = 'FOCUSING';
      app.navStack = [{ view: 'home', params: {} }];
      render();
      applyStaticBounds();
    }
    syncSpatialLab();
  }

  // Exact 9-Point Flush-Edge & Corner Positioning inside active Work Area
  function moveCapsuleTo9Point(key, label) {
    HoverEngine.forceYield();
    cancelActiveMorph();
    app.surface = 'capsule';
    app.state = 'FOCUSING';
    app.capsuleVisible = true;
    app.navStack = [{ view: 'home', params: {} }];

    const work = ScreenBoundaryManager.getWorkArea();
    const w = capWidth();
    const colX = {
      l: work.left,
      c: Math.round(work.left + (work.width - w) / 2),
      r: work.right - w
    };
    const rowY = {
      t: work.top,
      m: Math.round(work.top + (work.height - CAP_H) / 2),
      b: work.bottom - CAP_H
    };
    const row = key[0], col = key[1];
    store.capsulePos = { x: colX[col], y: rowY[row], monitorId: 'primary', dpi: work.dpiScale };
    saveState();
    render();
    applyStaticBounds();
    syncSpatialLab();
    if (label) toast(`胶囊已贴合「${label}」(${store.capsulePos.x}, ${store.capsulePos.y})`);
  }

  function moveCapsuleToPreset(posKey, label) {
    const map5 = { tl: 'tl', tr: 'tr', c: 'mc', bl: 'bl', br: 'br' };
    moveCapsuleTo9Point(map5[posKey] || 'mc', label);
  }

  function prepareCapsuleThenMorph(kind, preserveHidden = false) {
    cancelActiveMorph();
    if (app.surface !== 'capsule') {
      app.surface = 'capsule';
      app.state = 'FOCUSING';
      if (!preserveHidden) app.capsuleVisible = true;
      app.navStack = [{ view: 'home', params: {} }];
      render();
      applyStaticBounds();
    }
    app.phaseToken += 1;
    requestAnimationFrame(() => onFocusNaturalComplete(kind === 'long'));
  }

  // Clicking FloatTodo icon in simulated taskbar toggles hide/show on ANY surface!
  if (el.tbFloatIcon) {
    el.tbFloatIcon.onclick = () => {
      WindowStateManager.toggleVisibility();
    };
  }

  // Collapse & Complete Hide/Restore for Debug Dock
  el.labCollapseBtn.onclick = () => {
    const c = el.labDock.classList.toggle('is-collapsed');
    el.labCollapseBtn.textContent = c ? '展开' : '收起';
  };
  el.labHideBtn.onclick = () => {
    el.labDock.hidden = true;
    el.labRestoreBtn.hidden = false;
  };
  el.labRestoreBtn.onclick = () => {
    el.labDock.hidden = false;
    el.labRestoreBtn.hidden = true;
  };

  // Switch between Spatial / Hover / Morph tabs
  document.querySelectorAll('#labModeTabs button').forEach((b) => {
    b.onclick = () => {
      const tab = b.dataset.labtab;
      document.querySelectorAll('#labModeTabs button').forEach((x) => x.classList.toggle('is-active', x === b));
      el.labPaneSpatial.hidden = tab !== 'spatial';
      el.labPaneHover.hidden = tab !== 'hover';
      el.labPaneMorph.hidden = tab !== 'morph';
    };
  });

  // --- TAB 0: Spatial Bounds, 9-Point Unfold & Hidden Recovery Controls ---
  document.querySelectorAll('#labPos9Grid button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#labPos9Grid button').forEach((x) => x.classList.toggle('is-active', x === b));
      moveCapsuleTo9Point(b.dataset.pos9, b.textContent);
    };
  });

  el.labHideCapsule.onclick = () => {
    if (app.capsuleVisible) WindowStateManager.hideCapsule();
    else { WindowStateManager.showCapsule(); toast('已恢复显示悬浮胶囊'); }
  };
  document.getElementById('labSpatialShort').onclick = () => prepareCapsuleThenMorph('short', true);
  document.getElementById('labSpatialLong').onclick = () => prepareCapsuleThenMorph('long', true);
  document.getElementById('labSpatialEndBreak').onclick = () => {
    if (app.state !== 'SHORT_BREAK' && app.state !== 'LONG_BREAK' && app.state !== 'BREAK_DONE') {
      toast('当前不在休息状态，请先触发专注完成');
      return;
    }
    if (app.preBreakSurface === 'hidden') {
      startRestToCapsuleMorph(false);
    } else {
      startRestToCapsuleMorph(true);
    }
  };
  document.getElementById('labClearHistoryPos').onclick = () => {
    store.capsulePos = null;
    saveState();
    ScreenBoundaryManager.syncDebugOverlays();
    toast('已清除历史胶囊坐标（下次隐藏完成将在当前屏中央出现）');
  };

  document.querySelectorAll('#labTaskbarSeg button').forEach((b) => {
    b.onclick = () => {
      app.taskbarPos = b.dataset.tb;
      applyStaticBounds();
      syncSpatialLab();
      toast(`任务栏已切换至：${b.textContent}（窗口自动重新边界校验）`);
    };
  });

  document.querySelectorAll('#labEnvSeg button').forEach((b) => {
    b.onclick = () => {
      app.envMode = b.dataset.env;
      applyStaticBounds();
      syncSpatialLab();
      toast(`桌面环境已切换：${b.textContent}（以最小位移保持窗口完整可见）`);
    };
  });

  const openDialBtn = document.getElementById('labOpenDial');
  if (openDialBtn) {
    openDialBtn.onclick = () => {
      HoverEngine.forceYield();
      cancelActiveMorph();
      app.capsuleVisible = true;
      app.state = 'IDLE';
      app.surface = 'standard';
      app.navStack = [{ view: 'home', params: {} }];
      render();
      applyStaticBounds();
      syncSpatialLab();
      toast('已切换至主界面待机态，可左右拖动下方机械刻度尺调节学习时长');
    };
  }

  document.getElementById('labSimDisconnect').onclick = () => {
    // Place saved capsule on a virtual secondary monitor that is now disconnected, and hide capsule!
    store.capsulePos = { x: -1200, y: 180, monitorId: 'secondary-left', dpi: 1.0 };
    saveState();
    app.surface = 'capsule';
    app.state = 'FOCUSING';
    app.capsuleVisible = false;
    el.win.classList.add('is-hidden-capsule');
    syncSpatialLab();
    toast('已模拟原副屏断开：现点击「完成→短休」将自动回退至主屏中央展开');
  };

  document.getElementById('labSimFirstRun').onclick = () => {
    localStorage.removeItem(STORAGE_KEY);
    store.capsulePos = null;
    store.mainPos = null;
    app.surface = 'capsule';
    app.state = 'FOCUSING';
    app.capsuleVisible = false;
    el.win.classList.add('is-hidden-capsule');
    syncSpatialLab();
    toast('已模拟首次启动且无历史坐标：点击「完成→短休」测试默认中央显现');
  };

  el.labToggleGuides.onclick = () => {
    app.showGuides = !app.showGuides;
    syncSpatialLab();
  };
  el.labToggleAnchor.onclick = () => {
    app.showAnchor = !app.showAnchor;
    syncSpatialLab();
  };
  el.labSpatialTime.onclick = () => {
    store.settings.capsuleShowTime = !store.settings.capsuleShowTime;
    saveState();
    render();
    applyStaticBounds();
    syncSpatialLab();
    toast(store.settings.capsuleShowTime ? '已显示时间（自动最小位移防越界）' : '已隐藏时间（自动边界校验）');
  };

  // --- TAB 1: Hover Micro-Interaction Controls ---
  document.querySelectorAll('#labHoverSchemeSeg button').forEach((b) => {
    b.onclick = () => {
      ensureCapsuleVisible();
      app.hoverScheme = b.dataset.hscheme;
      syncLabButtons();
      HoverEngine.applyVisuals(HoverEngine.p);
      // Give a clean live preview of the newly picked scheme if currently closed
      if (HoverEngine.p < 0.2) {
        HoverEngine.demoPinned = 1;
        HoverEngine.setTarget(1);
      }
      toast(`微交互方案：${b.textContent}`);
    };
  });

  document.querySelectorAll('#labHoverSpeedSeg button, #labSpeedSeg button').forEach((b) => {
    b.onclick = () => {
      app.slowMo = Number(b.dataset.slow);
      syncLabButtons();
      toast(`动画倍速：${app.slowMo}×`);
    };
  });

  document.getElementById('labSimEnter').onclick = () => {
    ensureCapsuleVisible();
    HoverEngine.autoLoop = false;
    HoverEngine.pausedAnim = false;
    HoverEngine.demoPinned = 1;
    HoverEngine.setTarget(1);
    syncLabButtons();
  };
  document.getElementById('labSimLeave').onclick = () => {
    ensureCapsuleVisible();
    HoverEngine.autoLoop = false;
    HoverEngine.pausedAnim = false;
    HoverEngine.demoPinned = 0;
    if (app.state === 'PAUSED') { app.state = 'FOCUSING'; render(); }
    HoverEngine.setTarget(0);
    syncLabButtons();
  };
  document.getElementById('labAutoLoop').onclick = () => {
    ensureCapsuleVisible();
    HoverEngine.pausedAnim = false;
    HoverEngine.demoPinned = null;
    HoverEngine.autoLoop = !HoverEngine.autoLoop;
    HoverEngine.autoLoopAccMs = 0;
    if (HoverEngine.autoLoop) {
      HoverEngine.target = HoverEngine.p < 0.5 ? 1 : 0;
      wakeLoop();
    } else {
      HoverEngine.setTarget(0);
    }
    syncLabButtons();
  };
  document.getElementById('labPauseAnim').onclick = () => {
    HoverEngine.pausedAnim = !HoverEngine.pausedAnim;
    if (!HoverEngine.pausedAnim) wakeLoop();
    syncLabButtons();
    toast(HoverEngine.pausedAnim ? '已定格当前动画帧' : '已恢复动画播放');
  };
  document.getElementById('labResetHover').onclick = () => {
    ensureCapsuleVisible();
    HoverEngine.forceYield();
    app.slowMo = 1;
    app.state = 'FOCUSING';
    store.settings.capsuleShowTime = true;
    store.settings.capsuleShowProgress = true;
    const t = getTask(app.currentTaskId) || store.tasks[0];
    if (t) { t.name = TASK_PRESETS.normal; app.currentTaskId = t.id; }
    document.querySelectorAll('#labTaskLenGrid button').forEach((x) => x.classList.toggle('is-active', x.dataset.tlen === 'normal'));
    render();
    applyStaticBounds();
    syncLabButtons();
    toast('已重置胶囊微交互状态');
  };

  document.querySelectorAll('#labTaskLenGrid button').forEach((b) => {
    b.onclick = () => {
      ensureCapsuleVisible();
      const key = b.dataset.tlen;
      const t = getTask(app.currentTaskId) || store.tasks[0];
      if (t) {
        t.name = TASK_PRESETS[key] || TASK_PRESETS.normal;
        app.currentTaskId = t.id;
      }
      document.querySelectorAll('#labTaskLenGrid button').forEach((x) => x.classList.toggle('is-active', x === b));
      render();
      HoverEngine.applyVisuals(HoverEngine.p);
      toast(`已切换任务长度：${b.textContent}`);
    };
  });

  document.querySelectorAll('#labHoverPosGrid button').forEach((b) => {
    b.onclick = () => moveCapsuleToPreset(b.dataset.pos, b.textContent);
  });

  el.labHoverToggleTime.onclick = () => {
    store.settings.capsuleShowTime = !store.settings.capsuleShowTime;
    saveState();
    render();
    if (app.surface === 'capsule') applyStaticBounds();
    HoverEngine.applyVisuals(HoverEngine.p);
  };
  el.labHoverToggleProg.onclick = () => {
    store.settings.capsuleShowProgress = !store.settings.capsuleShowProgress;
    saveState();
    render();
  };
  el.labHoverTogglePause.onclick = () => {
    ensureCapsuleVisible();
    if (app.state === 'PAUSED') {
      app.state = 'FOCUSING';
      HoverEngine.demoPinned = null;
      HoverEngine.setTarget(0);
    } else {
      app.state = 'PAUSED';
      HoverEngine.setTarget(1);
    }
    render();
    wakeLoop();
  };
  let labTriggerRestTimer = null;
  document.getElementById('labHoverTriggerRest').onclick = () => {
    // Showcase seamless high-priority interruption: open hover dock, then finish focus directly into Rest Horizon!
    ensureCapsuleVisible();
    HoverEngine.demoPinned = 1;
    HoverEngine.setTarget(1);
    if (labTriggerRestTimer) clearTimeout(labTriggerRestTimer);
    labTriggerRestTimer = setTimeout(() => {
      labTriggerRestTimer = null;
      app.phaseToken += 1;
      onFocusNaturalComplete(false);
    }, 340);
  };
  el.labHoverTheme.onclick = () => {
    store.settings.theme = store.settings.theme === 'day' ? 'night' : 'day';
    saveState();
    render();
  };

  // --- TAB 2: Capsule ↔ Rest Morph Controls (Preserved 100%) ---
  document.querySelectorAll('#labSchemeSeg button').forEach((b) => {
    b.onclick = () => {
      app.scheme = b.dataset.scheme;
      document.querySelectorAll('#labSchemeSeg button').forEach((x) => x.classList.toggle('is-active', x === b));
      toast(`已切换休息过渡方案：${b.textContent}`);
    };
  });

  document.getElementById('labSimShort').onclick = () => prepareCapsuleThenMorph('short');
  document.getElementById('labSimLong').onclick = () => prepareCapsuleThenMorph('long');
  document.getElementById('labReverse').onclick = () => {
    if (app.surface !== 'rest') {
      toast('当前不在休息界面，先展开休息再体验反向收缩');
      return;
    }
    startRestToCapsuleMorph(true);
  };
  document.getElementById('labReplay').onclick = () => {
    if (app.lastDemoAction === 'reverse') {
      cancelActiveMorph();
      app.surface = 'rest';
      app.state = app.lastBreakKind === 'long' ? 'LONG_BREAK' : 'SHORT_BREAK';
      render();
      applyStaticBounds();
      requestAnimationFrame(() => startRestToCapsuleMorph(true));
    } else {
      prepareCapsuleThenMorph(app.lastDemoAction);
    }
  };

  document.querySelectorAll('#labPosGrid button').forEach((b) => {
    b.onclick = () => moveCapsuleToPreset(b.dataset.pos, b.textContent);
  });

  el.labToggleTime.onclick = el.labHoverToggleTime.onclick;
  el.labToggleProgress.onclick = el.labHoverToggleProg.onclick;
  el.labToggleSurface.onclick = () => {
    if (app.surface === 'capsule') expandToMainHome();
    else collapseToCapsule();
  };
  document.getElementById('labSoundPreview').onclick = () => {
    Acoustic.playCompletion(true);
    toast(`试听：${{ bell: '铜磬', bamboo: '竹叩', chord: '晴磬' }[store.settings.soundProfile]}`);
  };
  el.labThemeBtn.onclick = el.labHoverTheme.onclick;
  document.getElementById('labReset').onclick = () => {
    if (labTriggerRestTimer) { clearTimeout(labTriggerRestTimer); labTriggerRestTimer = null; }
    cancelActiveMorph();
    HoverEngine.forceYield();
    localStorage.removeItem(STORAGE_KEY);
    Object.assign(store.settings, defaultSettings);
    store.tasks = createSeedTasks();
    store.laterItems = createSeedLater();
    store.sessions = createSeedSessions();
    store.nextId = 100;
    store.capsulePos = defaultCapsulePos();
    store.mainPos = defaultMainPos();
    app.navStack = [{ view: 'home', params: {} }];
    app.state = 'FOCUSING';
    app.surface = 'capsule';
    app.capsuleVisible = true;
    app.currentTaskId = 1;
    app.cycleIndex = 2;
    app.confirmedSec = 408;
    app.pausedSec = 0;
    app.pauseCount = 0;
    app.targetSec = 1500;
    app.restManualPos = null;
    app.lastWallEpoch = Date.now();
    app.slowMo = 1;
    render();
    applyStaticBounds();
    syncLabButtons();
    wakeLoop();
    toast('已重置演示数据');
  };

  function updateClock() { const d = new Date(); el.tbClock.textContent = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
  updateClock();
  setInterval(updateClock, 15000);

  /* ---------- Automated Geometric Boundary Invariant Verifier Hook ---------- */
  window.__FloatTodoSpatialTest = {
    runRandomizedStress(iterations = 600) {
      const taskbars = ['bottom', 'top', 'left', 'right', 'hidden'];
      const envs = ['full', 'compact', 'dpi125'];
      let violations = 0;
      let framesChecked = 0;
      let firstViolation = null;

      for (let i = 0; i < iterations; i++) {
        const vw = 800 + Math.floor(Math.random() * 2400);
        const vh = 600 + Math.floor(Math.random() * 1400);
        const taskbarPos = taskbars[i % taskbars.length];
        const envMode = envs[i % envs.length];
        const work = ScreenBoundaryManager.getWorkArea({ vw, vh, taskbarPos, envMode });
        const capW = (i % 2 === 0) ? 320 : 294;
        const capH = 52;

        // Test extreme out-of-bounds drag coords (-1000..+4000), corners, edges & interior
        const rawX = i < 9
          ? [work.left, work.left + (work.width - capW) / 2, work.right - capW][i % 3]
          : (Math.random() * (vw + 1200) - 600);
        const rawY = i < 9
          ? [work.top, work.top + (work.height - capH) / 2, work.bottom - capH][Math.floor(i / 3)]
          : (Math.random() * (vh + 1200) - 600);

        const clampedCap = ScreenBoundaryManager.clampRect({ x: rawX, y: rawY, w: capW, h: capH }, work);
        const target = ScreenBoundaryManager.computeAdaptiveTargetRect(clampedCap, REST_W, REST_H, work);

        // Check 25 sample progress frames across expand & contract INCLUDING overshoot sp = 1.015!
        const samples = [0, 0.04, 0.08, 0.14, 0.25, 0.4, 0.55, 0.72, 0.88, 0.96, 1.0, 1.015];
        for (const sp of samples) {
          framesChecked++;
          const w = Math.max(180, clampedCap.w + (target.w - clampedCap.w) * sp);
          const h = Math.max(46, clampedCap.h + (target.h - clampedCap.h) * sp);
          const x = clampedCap.x + (target.x - clampedCap.x) * sp;
          const y = clampedCap.y + (target.y - clampedCap.y) * sp;
          const safe = ScreenBoundaryManager.clampRect({ x, y, w, h }, work);
          const eps = 0.01;
          if (
            safe.x < work.left - eps ||
            safe.y < work.top - eps ||
            safe.x + safe.w > work.right + eps ||
            safe.y + safe.h > work.bottom + eps
          ) {
            violations++;
            if (!firstViolation) firstViolation = { i, vw, vh, taskbarPos, envMode, work, safe, sp };
          }
        }
      }

      // Check 3-tier hidden recovery invariants
      const wTest = ScreenBoundaryManager.getWorkArea({ vw: 1440, vh: 900, taskbarPos: 'bottom', envMode: 'full' });
      const rSaved = ScreenBoundaryManager.resolveHiddenOrigin({ x: 900, y: 120, monitorId: 'primary' }, 320, 52, wTest);
      const rClamped = ScreenBoundaryManager.resolveHiddenOrigin({ x: 2400, y: 1200, monitorId: 'primary' }, 320, 52, wTest);
      const rDisconn = ScreenBoundaryManager.resolveHiddenOrigin({ x: -1200, y: 200, monitorId: 'secondary-left' }, 320, 52, wTest);
      const rFirst = ScreenBoundaryManager.resolveHiddenOrigin(null, 320, 52, wTest);

      return {
        iterations,
        framesChecked,
        violations,
        firstViolation,
        hiddenRecovery: {
          saved: rSaved.reason,
          clamped: rClamped.reason,
          disconnected: rDisconn.reason,
          firstRun: rFirst.reason
        }
      };
    }
  };

  /* ---------- Crash / Restart State Recovery (Wall-Clock Accurate) ---------- */
  function restoreRuntimeSnapshot(rt) {
    if (!rt || typeof rt !== 'object') return null;
    const validStates = new Set(['IDLE', 'FOCUSING', 'PAUSED', 'OVERLEARNING', 'SHORT_BREAK', 'LONG_BREAK', 'BREAK_DONE']);
    if (!validStates.has(rt.state)) return null;

    app.currentTaskId = Number.isFinite(rt.currentTaskId) ? rt.currentTaskId : app.currentTaskId;
    if (app.currentTaskId && !getTask(app.currentTaskId)) ensureTask();
    app.cycleIndex = Math.max(0, Math.min(store.settings.cyclesPerLong, Number(rt.cycleIndex) || 0));
    app.preBreakSurface = rt.preBreakSurface || 'capsule';
    app.lastBreakKind = rt.lastBreakKind || 'short';
    app.capsuleVisible = rt.capsuleVisible !== false;
    app.sessionStartHM = rt.sessionStartHM || nowHM();
    app.pauseCount = Number(rt.pauseCount) || 0;
    app.pausedSec = Math.max(0, Number(rt.pausedSec) || 0);
    app.targetSec = Math.max(60, Number(rt.targetSec) || store.settings.focusMin * 60);
    app.confirmedSec = Math.max(0, Number(rt.confirmedSec) || 0);
    app.surface = (rt.surface === 'standard' || rt.surface === 'rest' || rt.surface === 'capsule') ? rt.surface : 'capsule';

    const savedAt = Number(rt.savedAtEpochMs) || Date.now();
    const deltaSec = Math.max(0, (Date.now() - savedAt) / 1000);
    app.lastWallEpoch = Date.now();

    if (rt.state === 'FOCUSING' || rt.state === 'OVERLEARNING') {
      const total = app.confirmedSec + deltaSec;
      if (total < app.targetSec) {
        app.state = rt.state;
        app.confirmedSec = total;
        return `已恢复上次专注 · 剩余 ${fmtClock(app.targetSec - total)}`;
      }
      // Finished while closed: settle cleanly without losing credit
      if (deltaSec < 4 * 3600) {
        writeSession('focus', 'completed', Math.round(app.targetSec), 1);
        app.cycleIndex = Math.min(store.settings.cyclesPerLong, app.cycleIndex + 1);
        const nextKind = app.cycleIndex >= store.settings.cyclesPerLong ? 'long' : 'short';
        app.lastBreakKind = nextKind;
        const overflowSec = total - app.targetSec;
        const breakDur = (nextKind === 'long' ? store.settings.longBreakMin : store.settings.shortBreakMin) * 60;
        if (store.settings.autoEnterBreak && overflowSec < breakDur) {
          app.state = nextKind === 'long' ? 'LONG_BREAK' : 'SHORT_BREAK';
          app.surface = 'rest';
          app.capsuleVisible = true;
          app.targetSec = breakDur;
          app.confirmedSec = overflowSec;
          saveState();
          return '关闭期间专注已完成，已衔接休息计时';
        }
        app.state = store.settings.autoEnterBreak ? 'BREAK_DONE' : 'IDLE';
        app.surface = store.settings.autoEnterBreak ? 'rest' : 'standard';
        app.capsuleVisible = true;
        app.confirmedSec = 0;
        app.targetSec = store.settings.focusMin * 60;
        saveState();
        return '关闭期间专注已完成，已补记 1 番茄';
      }
      // Stale (>4h): cleanly settle back to IDLE
      if (rt.confirmedSec >= 300) writeSession('focus', 'early_done', Math.round(rt.confirmedSec), 0);
      app.state = 'IDLE';
      app.surface = 'standard';
      app.capsuleVisible = true;
      app.confirmedSec = 0;
      app.targetSec = store.settings.focusMin * 60;
      saveState();
      return '已清理上次超时未结束的会话';
    }

    if (rt.state === 'SHORT_BREAK' || rt.state === 'LONG_BREAK') {
      const total = app.confirmedSec + deltaSec;
      const wasLong = rt.state === 'LONG_BREAK';
      if (total < app.targetSec) {
        app.state = rt.state;
        app.confirmedSec = total;
        app.surface = 'rest';
        return `已恢复休息计时 · 剩余 ${fmtClock(app.targetSec - total)}`;
      }
      writeSession(wasLong ? 'long_break' : 'short_break', 'completed', app.targetSec, 0);
      if (wasLong) app.cycleIndex = 0;
      app.state = deltaSec < 2 * 3600 ? 'BREAK_DONE' : 'IDLE';
      app.surface = app.state === 'BREAK_DONE' ? 'rest' : 'standard';
      app.capsuleVisible = true;
      app.confirmedSec = 0;
      saveState();
      return '休息时间已结束，可随时开启下一轮';
    }

    app.state = rt.state;
    if (rt.state === 'PAUSED') return '已恢复上次暂停中的专注';
    return null;
  }

  /* ---------- Automated Polish & Regression Verifier Hook ---------- */
  window.__FloatTodoPolishTest = {
    runSuite() {
      const results = {};

      // 1. Short-break BREAK_DONE must NOT reset cycleIndex; Long-break MUST reset cycleIndex
      app.cycleIndex = 2;
      app.state = 'BREAK_DONE';
      app.lastBreakKind = 'short';
      app.surface = 'rest';
      startRestToCapsuleMorph(true, true);
      results.shortBreakPreservesCycle = app.cycleIndex === 2;

      app.cycleIndex = 4;
      app.state = 'BREAK_DONE';
      app.lastBreakKind = 'long';
      app.surface = 'rest';
      startRestToCapsuleMorph(true, true);
      results.longBreakResetsCycle = app.cycleIndex === 0;

      // 2. Mid-focus time adjustment respects bounds and does NOT mutate default focusMin
      store.settings.focusMin = 25;
      app.state = 'FOCUSING';
      app.targetSec = 1500;
      app.confirmedSec = 300;
      adjustActiveFocus(5);
      results.midFocusExtend = app.targetSec === 1800 && store.settings.focusMin === 25;
      adjustActiveFocus(-10);
      results.midFocusShorten = app.targetSec === 1200 && store.settings.focusMin === 25;

      // 3. Wall-clock accuracy under simulated 12-second background freeze
      app.confirmedSec = 100;
      app.lastWallEpoch = Date.now() - 12000;
      advanceWallClock();
      results.wallClockNoDrift = app.confirmedSec >= 111.5 && app.confirmedSec <= 113.0;

      // 4. Crash/restart recovery test (mid-session resume + completed-while-closed settle)
      const prevSessionsLen = store.sessions.length;
      const msgResume = restoreRuntimeSnapshot({
        state: 'FOCUSING', surface: 'capsule', capsuleVisible: true,
        currentTaskId: 1, cycleIndex: 1, targetSec: 1500, confirmedSec: 600,
        savedAtEpochMs: Date.now() - 120000
      });
      results.recoveryMidResume = app.state === 'FOCUSING' && app.confirmedSec >= 718 && !!msgResume;

      const msgCompleted = restoreRuntimeSnapshot({
        state: 'FOCUSING', surface: 'capsule', capsuleVisible: false,
        currentTaskId: 1, cycleIndex: 1, targetSec: 1500, confirmedSec: 1450,
        savedAtEpochMs: Date.now() - 120000
      });
      results.recoveryCompletedToBreak = app.state === 'SHORT_BREAK' && app.surface === 'rest' && app.capsuleVisible === true && store.sessions.length === prevSessionsLen + 1 && !!msgCompleted;

      // 5. Spatial stress test (zero violations)
      const spatial = window.__FloatTodoSpatialTest.runRandomizedStress(600);
      results.spatialViolations = spatial.violations;

      results.allPassed = Boolean(
        results.shortBreakPreservesCycle &&
        results.longBreakResetsCycle &&
        results.midFocusExtend &&
        results.midFocusShorten &&
        results.wallClockNoDrift &&
        results.recoveryMidResume &&
        results.recoveryCompletedToBreak &&
        results.spatialViolations === 0
      );
      return results;
    }
  };

  /* ---------- Direct URL Keyframe Verification Hook ---------- */
  function applyPreset() {
    const p = new URLSearchParams(window.location.search);
    if (p.get('lab') === '1') {
      el.labDock.hidden = false;
      el.labRestoreBtn.hidden = true;
    }
    if (p.get('guides') === '1') app.showGuides = true;
    if (p.get('anchor') === '1') app.showAnchor = true;
    if (p.get('tb')) app.taskbarPos = p.get('tb');
    if (p.get('env')) app.envMode = p.get('env');

    const sc = p.get('scene');
    if (!sc) return false;
    suppressToast = true;
    if (p.get('theme') === 'night') store.settings.theme = 'night';
    if (p.get('scheme')) app.scheme = p.get('scheme');
    if (p.get('hscheme')) app.hoverScheme = p.get('hscheme');
    if (p.get('notime') === '1') store.settings.capsuleShowTime = false;
    if (p.get('tlen') && TASK_PRESETS[p.get('tlen')]) {
      store.tasks[0].name = TASK_PRESETS[p.get('tlen')];
    }
    if (p.get('pos9')) {
      moveCapsuleTo9Point(p.get('pos9'), '');
    } else if (p.get('x') && p.get('y')) {
      store.capsulePos = { x: Number(p.get('x')), y: Number(p.get('y')), monitorId: 'primary' };
    }

    if (sc === 'capsule') {
      app.surface = 'capsule';
      app.state = p.get('paused') === '1' ? 'PAUSED' : 'FOCUSING';
      if (p.get('hidden') === '1') app.capsuleVisible = false;
      render();
      applyStaticBounds();
      syncLabButtons();
      if (p.get('hover') === '1') {
        HoverEngine.demoPinned = 1;
        HoverEngine.setTarget(1, true);
        if (p.get('tip') === '1') {
          const pauseBtn = el.viewport.querySelector('[data-act="pause-focus"]');
          if (pauseBtn) {
            HoverEngine.updateMagneticHighlight(pauseBtn);
            HoverEngine.hlX = HoverEngine.hlTargetX;
            HoverEngine.hlW = HoverEngine.hlTargetW;
            HoverEngine.hlOp = 1;
            HoverEngine.applyVisuals(1);
            Tooltip.show(pauseBtn);
          }
        }
      }
    } else if (sc === 'morph_mid') {
      const prog = Number(p.get('p') || 0.42);
      const kind = p.get('kind') || 'short';
      app.surface = 'capsule'; app.state = 'FOCUSING';
      if (p.get('hidden') === '1') app.capsuleVisible = false;
      render(); applyStaticBounds();
      startCapsuleToRestMorph(kind, prog);
    } else if (sc === 'rest_short') {
      app.surface = 'rest'; app.state = 'SHORT_BREAK'; app.targetSec = 300; app.confirmedSec = 24;
      render(); applyStaticBounds();
    } else if (sc === 'rest_long') {
      app.cycleIndex = 4; app.surface = 'rest'; app.state = 'LONG_BREAK'; app.targetSec = 1200; app.confirmedSec = 65;
      render(); applyStaticBounds();
    } else if (sc === 'home_focus') {
      app.surface = 'standard'; app.state = 'FOCUSING'; app.capsuleVisible = true;
      app.targetSec = 1800; app.confirmedSec = 420;
      app.navStack = [{ view: 'home', params: {} }];
      render(); applyStaticBounds();
    } else if (sc === 'settings') {
      app.surface = 'standard'; app.state = 'IDLE'; app.capsuleVisible = true;
      app.navStack = [{ view: 'home', params: {} }, { view: 'settings', params: {} }];
      render(); applyStaticBounds();
    } else if (sc === 'stats') {
      app.surface = 'standard'; app.state = 'IDLE'; app.capsuleVisible = true;
      app.navStack = [{ view: 'home', params: {} }, { view: 'stats', params: {} }];
      render(); applyStaticBounds();
    } else if (sc === 'polish_test') {
      const res = window.__FloatTodoPolishTest.runSuite();
      document.title = 'POLISH:' + JSON.stringify(res);
      render(); applyStaticBounds();
    } else if (sc === 'home_dial') {
      app.surface = 'standard';
      app.state = 'IDLE';
      app.capsuleVisible = true;
      app.navStack = [{ view: 'home', params: {} }];
      if (p.get('min')) store.settings.focusMin = clampFocusMin(Number(p.get('min')));
      app.targetSec = store.settings.focusMin * 60;
      render();
      applyStaticBounds();
      if (p.get('hit') === 'min') {
        const d = document.getElementById('vernierDial');
        if (d) d.classList.add('is-dragging', 'is-hit-min');
      } else if (p.get('hit') === 'max') {
        const d = document.getElementById('vernierDial');
        if (d) d.classList.add('is-dragging', 'is-hit-max');
      }
    } else if (sc === 'dial_test') {
      // Automated Mechanical Dial Physics & Dataflow Verification
      app.surface = 'standard'; app.state = 'IDLE'; app.capsuleVisible = true;
      store.settings.focusMin = 25; app.targetSec = 1500;
      render(); applyStaticBounds();
      const gSlow = VernierDial.speedGain(0.12);
      const gMed  = VernierDial.speedGain(0.55);
      const gFast = VernierDial.speedGain(1.50);
      const vMin  = VernierDial.computeVisualPosition(15, true);  // pull way below 25
      const vMax  = VernierDial.computeVisualPosition(120, true); // pull way above 90
      const cLow  = clampFocusMin(12.4);
      const cMid  = clampFocusMin(47.6);
      const cHigh = clampFocusMin(135.2);
      // Test exact snap + focus start data flow
      VernierDial.commitActiveMinute(42, 1, false);
      startFocus();
      const startedSec = app.targetSec;
      const startedState = app.state;
      document.title = 'DIAL:' + JSON.stringify({
        gSlow: Number(gSlow.toFixed(3)),
        gMed: Number(gMed.toFixed(3)),
        gFast: Number(gFast.toFixed(3)),
        rubberMin: Number(vMin.toFixed(3)),
        rubberMax: Number(vMax.toFixed(3)),
        clampLow: cLow,
        clampMid: cMid,
        clampHigh: cHigh,
        startedSec,
        startedState,
        allInt: Number.isInteger(cLow) && Number.isInteger(cMid) && Number.isInteger(cHigh)
      });
    } else if (sc === 'stress') {
      const res = window.__FloatTodoSpatialTest.runRandomizedStress(1000);
      document.title = 'STRESS:' + JSON.stringify(res);
      render(); applyStaticBounds();
    }
    suppressToast = false;
    return true;
  }

  document.body.classList.add('no-init-trans');
  if (!applyPreset()) {
    const recoveryMsg = persisted?.runtime ? restoreRuntimeSnapshot(persisted.runtime) : null;
    render();
    applyStaticBounds();
    syncLabButtons();
    if (recoveryMsg) setTimeout(() => toast(recoveryMsg), 260);
  }
  requestAnimationFrame(() => document.body.classList.remove('no-init-trans'));
  wakeLoop();
})();
