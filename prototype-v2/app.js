/* ==========================================================================
   FloatTodo · 墨刻时仪 v2 (Minimalist Refinement)
   - Single Source of Truth State Machine
   - Explicit Push/Pop Navigation Stack (Zero dead-ends, unified Back button)
   - Free, User-Owned Tasks (No forced projects, workflows, or categories)
   ========================================================================== */

(() => {
  'use strict';

  /* ---------- Synthesized Desk Bell & Tactile Click (Web Audio API) ---------- */
  const Sound = {
    ctx: null,
    play(type) {
      if (!store.settings.sound) return;
      try {
        if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        const ctx = this.ctx;
        if (ctx.state === 'suspended') ctx.resume();
        const now = ctx.currentTime;
        if (type === 'chime') {
          [528, 1056, 1584].forEach((f, i) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f, now);
            g.gain.setValueAtTime(0.0001, now);
            g.gain.exponentialRampToValueAtTime(0.10 / (i + 1), now + 0.015);
            g.gain.exponentialRampToValueAtTime(0.0001, now + (i === 0 ? 1.7 : 0.8));
            osc.connect(g).connect(ctx.destination);
            osc.start(now);
            osc.stop(now + 1.8);
          });
        } else if (type === 'rest') {
          [396, 528].forEach((f, idx) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            const t = now + idx * 0.14;
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f, t);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
            osc.connect(g).connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 1.25);
          });
        } else {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(720, now);
          osc.frequency.exponentialRampToValueAtTime(220, now + 0.032);
          g.gain.setValueAtTime(0.045, now);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);
          osc.connect(g).connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.04);
        }
      } catch (_) {}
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
  const nowHM = () => {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };
  const todayKey = () => {
    const d = new Date();
    return Number(`${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`);
  };
  const dayLabel = (k) => {
    if (k === TODAY) return '今天';
    if (k === TODAY - 1) return '昨天';
    const s = String(k);
    return `${Number(s.slice(4, 6))}月${Number(s.slice(6, 8))}日`;
  };

  const SVG_BACK = '<svg viewBox="0 0 20 20"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg>';
  const SVG_CLOSE = '<svg viewBox="0 0 20 20"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>';
  const SVG_POMO = '<svg class="pomo-seal" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.8" width="11.6" height="10" rx="3.2" fill="currentColor" stroke="none" opacity="0.9"/><path d="M8 1.5v2.4M5.8 2.8c1 .6 3.4.6 4.4 0" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>';

  const TODAY = todayKey();
  const YESTERDAY = TODAY - 1;

  /* ---------- Store (Simple, Free, User-Owned Data) ---------- */
  const store = {
    settings: {
      focusMin: 25,
      shortBreakMin: 5,
      longBreakMin: 20,
      cyclesPerLong: 4,
      strictMode: false,
      autoEnterBreak: true,
      autoStartFocus: false,
      autoCapsule: true,
      sound: true,
      notify: true,
      theme: 'day',
      pinned: true
    },
    tasks: [
      {
        id: 1,
        name: '精读操作系统虚拟内存与多级页表',
        note: '重点理解 TLB 命中与缺页中断处理流程',
        subs: [
          { text: '梳理页表项 PTE 结构', done: true },
          { text: '整理工作集与页面置换算法', done: false }
        ],
        donePomo: 2,
        actualSec: 3000,
        done: false
      },
      {
        id: 2,
        name: '调通 LangChain Agent 工具调用链路',
        note: '',
        subs: [],
        donePomo: 1,
        actualSec: 2580, // 1 full + 18m early_done
        done: false
      },
      {
        id: 3,
        name: '复习 JVM G1 垃圾回收调优参数',
        note: '',
        subs: [],
        donePomo: 0,
        actualSec: 0,
        done: false
      },
      {
        id: 4,
        name: '英语高频学术词 50 个',
        note: '',
        subs: [],
        donePomo: 1,
        actualSec: 1500,
        done: true
      }
    ],
    laterItems: [
      { id: 901, text: '16:30 回复导师确认组会时间' },
      { id: 902, text: '查一下本地向量检索的内存占用' }
    ],
    sessions: [
      {
        id: 10,
        taskId: 1,
        taskTitle: '精读操作系统虚拟内存与多级页表',
        kind: 'focus',
        startHM: '09:10',
        endHM: '09:35',
        statDay: TODAY,
        actualSec: 1500,
        pausedSec: 0,
        pauseCount: 0,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: '画完了两级页表地址翻译图'
      },
      {
        id: 11,
        taskId: 1,
        taskTitle: '精读操作系统虚拟内存与多级页表',
        kind: 'focus',
        startHM: '09:42',
        endHM: '10:09',
        statDay: TODAY,
        actualSec: 1500,
        pausedSec: 120,
        pauseCount: 1,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: '中途接了 2 分钟电话，回来完整收尾'
      },
      {
        id: 12,
        taskId: 2,
        taskTitle: '调通 LangChain Agent 工具调用链路',
        kind: 'focus',
        startHM: '10:30',
        endHM: '10:48',
        statDay: TODAY,
        actualSec: 1080,
        pausedSec: 0,
        pauseCount: 0,
        pomoCredit: 0,
        status: 'early_done',
        source: 'timer',
        note: '提前跑通工具回调，保留真实 18 分钟专注'
      },
      {
        id: 13,
        taskId: 4,
        taskTitle: '英语高频学术词 50 个',
        kind: 'focus',
        startHM: '13:30',
        endHM: '13:55',
        statDay: TODAY,
        actualSec: 1500,
        pausedSec: 0,
        pauseCount: 0,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: ''
      },
      {
        id: 14,
        taskId: 3,
        taskTitle: '复习 JVM G1 垃圾回收调优参数',
        kind: 'focus',
        startHM: '20:10',
        endHM: '20:35',
        statDay: YESTERDAY,
        actualSec: 1500,
        pausedSec: 0,
        pauseCount: 0,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: '整理了 Mixed GC 触发阈值'
      }
    ],
    nextId: 100
  };

  /* ---------- Single Source of Truth: Timer + Navigation Stack ---------- */
  const app = {
    // Explicit Navigation Stack: always push() / pop()
    navStack: [{ view: 'home', params: {} }],
    navAnim: 'fade', // 'push' | 'pop' | 'fade'

    // Timer Engine
    state: 'IDLE', // IDLE | FOCUSING | PAUSED | OVERLEARNING | SHORT_BREAK | LONG_BREAK | BREAK_DONE
    surface: 'standard', // standard | capsule | rest
    currentTaskId: 1,
    cycleIndex: 2,
    targetSec: 1500,
    confirmedSec: 0,
    pausedSec: 0,
    pauseCount: 0,
    sessionStartHM: '',
    lastBreakKind: 'short',
    speed: 1,
    lastTickPerf: 0,
    tickHandle: null,

    // Sub-view UI state
    statsSubTab: 'stats', // 'stats' | 'records'
    showDoneTasks: false,
    showLaterTasks: false,
    slipOpen: false,
    drawerOpen: false
  };

  /* ---------- DOM ---------- */
  const el = {
    win: document.getElementById('floatWindow'),
    viewport: document.getElementById('pageViewport'),
    filament: document.getElementById('capsuleFilamentFill'),
    slip: document.getElementById('interruptionSlip'),
    slipForm: document.getElementById('slipForm'),
    slipInput: document.getElementById('slipInput'),
    slipCloseBtn: document.getElementById('slipCloseBtn'),
    drawerBackdrop: document.getElementById('drawerBackdrop'),
    drawerSheet: document.getElementById('drawerSheet'),
    modalOverlay: document.getElementById('modalOverlay'),
    modalCard: document.getElementById('modalCard'),
    toast: document.getElementById('toastPill')
  };

  let toastTimer = null;
  let suppressToast = false;
  function toast(msg) {
    if (suppressToast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2300);
  }

  /* ---------- Navigation Stack Operations (Strict Back Guarantee) ---------- */
  function currentRoute() {
    return app.navStack[app.navStack.length - 1];
  }
  function pushView(view, params = {}) {
    closeDrawer();
    closeSlip();
    app.surface = 'standard';
    app.navStack.push({ view, params });
    app.navAnim = 'push';
    render();
  }
  function popView() {
    closeDrawer();
    closeSlip();
    if (app.navStack.length > 1) {
      app.navStack.pop();
      app.navAnim = 'pop';
      if (currentRoute().view === 'home' && (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK' || app.state === 'BREAK_DONE')) {
        app.surface = 'rest';
      }
      render();
    }
  }
  function goHome(targetSurface = null) {
    closeDrawer();
    closeSlip();
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = 'pop';
    if (targetSurface) app.surface = targetSurface;
    render();
  }

  /* ---------- Task Helpers ---------- */
  const getTask = (id) => store.tasks.find((t) => t.id === id) || null;
  const openTasks = () => store.tasks.filter((t) => !t.done);
  const doneTasks = () => store.tasks.filter((t) => t.done);
  function currentTask() {
    const t = getTask(app.currentTaskId);
    if (t && !t.done) return t;
    const first = openTasks()[0] || null;
    app.currentTaskId = first ? first.id : 0;
    return first;
  }

  /* ---------- Timer Engine ---------- */
  function startTickLoop() {
    if (app.tickHandle) return;
    app.lastTickPerf = performance.now();
    app.tickHandle = setInterval(() => {
      const now = performance.now();
      const dt = ((now - app.lastTickPerf) / 1000) * app.speed;
      app.lastTickPerf = now;

      if (app.state === 'FOCUSING' || app.state === 'OVERLEARNING' || app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK') {
        app.confirmedSec += dt;
        if (app.confirmedSec >= app.targetSec) {
          app.confirmedSec = app.targetSec;
          onPhaseEnd();
        } else {
          updateLiveClock();
        }
      } else if (app.state === 'PAUSED') {
        app.pausedSec += dt;
        updateLiveClock();
      }
    }, 200);
  }
  function stopTickLoop() {
    if (app.tickHandle) {
      clearInterval(app.tickHandle);
      app.tickHandle = null;
    }
  }

  function startFocus(taskId = app.currentTaskId) {
    if (taskId !== undefined) app.currentTaskId = taskId;
    app.state = 'FOCUSING';
    app.targetSec = store.settings.focusMin * 60;
    app.confirmedSec = 0;
    app.pausedSec = 0;
    app.pauseCount = 0;
    app.sessionStartHM = nowHM();
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = 'fade';
    app.surface = store.settings.autoCapsule ? 'capsule' : 'standard';
    Sound.play('tick');
    startTickLoop();
    render();
  }

  function pauseFocus() {
    if (app.state !== 'FOCUSING') return;
    if (store.settings.strictMode) {
      toast('严格模式下不可暂停');
      return;
    }
    app.state = 'PAUSED';
    app.pauseCount += 1;
    Sound.play('tick');
    render();
  }

  function resumeFocus() {
    if (app.state !== 'PAUSED') return;
    app.state = 'FOCUSING';
    app.lastTickPerf = performance.now();
    Sound.play('tick');
    render();
  }

  function writeSession(kind, status, actualSec, pomoCredit, source = 'timer', taskOverride = null, note = '') {
    const t = taskOverride !== undefined ? taskOverride : getTask(app.currentTaskId);
    const entry = {
      id: ++store.nextId,
      taskId: t ? t.id : 0,
      taskTitle: t ? t.name : '自由专注',
      kind,
      startHM: app.sessionStartHM || nowHM(),
      endHM: nowHM(),
      statDay: TODAY,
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
      if (status === 'completed') {
        t.donePomo += pomoCredit;
        t.actualSec += Math.round(actualSec);
      } else if (status === 'early_done') {
        t.actualSec += Math.round(actualSec);
      }
    }
    return entry;
  }

  function onPhaseEnd() {
    if (app.state === 'FOCUSING' || app.state === 'OVERLEARNING') {
      writeSession('focus', 'completed', app.targetSec, 1);
      app.cycleIndex += 1;
      Sound.play('chime');
      closeSlip();

      const isLong = app.cycleIndex >= store.settings.cyclesPerLong;
      if (store.settings.autoEnterBreak) {
        enterBreak(isLong ? 'long' : 'short');
      } else {
        app.state = 'IDLE';
        app.surface = 'standard';
        stopTickLoop();
        render();
        toast('已完成 1 个完整番茄');
      }
    } else if (app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK') {
      const wasLong = app.state === 'LONG_BREAK';
      writeSession(wasLong ? 'long_break' : 'short_break', 'completed', app.targetSec, 0);
      if (wasLong) app.cycleIndex = 0;
      app.lastBreakKind = wasLong ? 'long' : 'short';
      Sound.play('rest');

      if (store.settings.autoStartFocus) {
        startFocus();
      } else {
        app.state = 'BREAK_DONE';
        app.navStack = [{ view: 'home', params: {} }];
        app.surface = 'rest';
        stopTickLoop();
        render();
      }
    }
  }

  function enterBreak(kind) {
    app.lastBreakKind = kind;
    app.state = kind === 'long' ? 'LONG_BREAK' : 'SHORT_BREAK';
    app.navStack = [{ view: 'home', params: {} }];
    app.navAnim = 'fade';
    app.surface = 'rest';
    app.targetSec = (kind === 'long' ? store.settings.longBreakMin : store.settings.shortBreakMin) * 60;
    app.confirmedSec = 0;
    app.pausedSec = 0;
    app.pauseCount = 0;
    app.sessionStartHM = nowHM();
    startTickLoop();
    render();
  }

  function skipBreak() {
    if (app.state !== 'SHORT_BREAK' && app.state !== 'LONG_BREAK') return;
    const wasLong = app.state === 'LONG_BREAK';
    writeSession(wasLong ? 'long_break' : 'short_break', 'skipped', app.confirmedSec, 0);
    if (wasLong) app.cycleIndex = 0;
    app.state = 'IDLE';
    app.surface = 'standard';
    stopTickLoop();
    render();
  }

  function abortFocus() {
    if (app.state !== 'FOCUSING' && app.state !== 'PAUSED' && app.state !== 'OVERLEARNING') return;
    writeSession('focus', 'aborted', app.confirmedSec, 0);
    app.state = 'IDLE';
    app.surface = 'standard';
    app.confirmedSec = 0;
    closeSlip();
    stopTickLoop();
    render();
    toast('已结束本次计时');
  }

  function finishActiveFocus() {
    const t = getTask(app.currentTaskId);
    const elapsed = Math.floor(app.confirmedSec);
    if (elapsed < 300) {
      if (t) t.done = true;
      writeSession('focus', 'aborted', elapsed, 0);
      app.state = 'IDLE';
      app.surface = 'standard';
      app.confirmedSec = 0;
      closeSlip();
      stopTickLoop();
      currentTask();
      render();
      toast('未满 5 分钟，本次未计入有效番茄');
      return;
    }

    const mins = Math.round(elapsed / 60);
    const rem = Math.max(1, Math.ceil((app.targetSec - elapsed) / 60));
    openModal('结束当前专注', `已有效专注 ${mins} 分钟（距完整周期还剩 ${rem} 分钟）。`, `
      <div class="choice-list">
        <button class="choice-btn" id="mOverlearn">
          <strong>继续复盘 ${rem} 分钟至铃响（推荐）</strong>
          <span>${t ? '任务标为完成 · ' : ''}铃响后计入 1 个完整番茄</span>
        </button>
        <button class="choice-btn" id="mEarlyBreak">
          <strong>提前结束并进入短休息</strong>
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
      closeModal();
      render();
      toast('进入复盘收尾，铃响后计完整 1 番茄');
    };
    document.getElementById('mEarlyBreak').onclick = () => {
      if (t) t.done = true;
      writeSession('focus', 'early_done', elapsed, 0);
      currentTask();
      closeModal();
      enterBreak('short');
      toast(`已保留 ${mins} 分钟真实专注记录`);
    };
    document.getElementById('mEarlyIdle').onclick = () => {
      if (t) t.done = true;
      writeSession('focus', 'early_done', elapsed, 0);
      app.state = 'IDLE';
      app.surface = 'standard';
      stopTickLoop();
      currentTask();
      closeModal();
      render();
      toast(`已保留 ${mins} 分钟真实专注记录`);
    };
  }

  /* ---------- Overlays (Always Explicit Close) ---------- */
  function openModal(title, desc, bodyHtml) {
    el.modalCard.innerHTML = `
      <div class="modal-head">
        <h3>${esc(title)}</h3>
        <button class="icon-btn" id="modalCloseBtn" title="关闭 (Esc)" aria-label="关闭">${SVG_CLOSE}</button>
      </div>
      ${desc ? `<p>${esc(desc)}</p>` : ''}
      ${bodyHtml}
    `;
    el.modalOverlay.hidden = false;
    document.getElementById('modalCloseBtn').onclick = closeModal;
  }
  function closeModal() {
    el.modalOverlay.hidden = true;
  }
  el.modalOverlay.addEventListener('click', (e) => {
    if (e.target === el.modalOverlay) closeModal();
  });

  function openSwitcherDrawer() {
    const list = openTasks();
    const curId = app.currentTaskId;
    app.drawerOpen = true;
    el.drawerSheet.innerHTML = `
      <div class="drawer-head">
        <strong>选择当前专注任务</strong>
        <button class="icon-btn" id="drawerCloseBtn" title="关闭" aria-label="关闭">${SVG_CLOSE}</button>
      </div>
      <div class="drawer-list">
        ${list.map((t) => `
          <button class="drawer-item ${t.id === curId ? 'is-cur' : ''}" data-act="pick-current" data-id="${t.id}">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.name)}</span>
            ${t.id === curId ? '<span>✓</span>' : ''}
          </button>
        `).join('')}
        <button class="drawer-item ${curId === 0 ? 'is-cur' : ''}" data-act="pick-current" data-id="0">
          <span style="color:var(--ink-muted)">自由专注（不绑定任务）</span>
          ${curId === 0 ? '<span>✓</span>' : ''}
        </button>
      </div>
      <div class="drawer-foot">
        <button class="text-action" data-act="goto" data-view="tasks">全部任务 →</button>
        <div style="display:flex;gap:4px;align-items:center">
          ${curId ? `<button class="btn ghost" data-act="edit-task" data-id="${curId}">编辑当前</button>` : ''}
          <button class="btn ghost" id="drawerCancelBtn">关闭</button>
        </div>
      </div>
    `;
    el.drawerBackdrop.hidden = false;
    document.getElementById('drawerCloseBtn').onclick = closeDrawer;
    document.getElementById('drawerCancelBtn').onclick = closeDrawer;
  }
  function closeDrawer() {
    app.drawerOpen = false;
    el.drawerBackdrop.hidden = true;
  }
  el.drawerBackdrop.addEventListener('click', (e) => {
    if (e.target === el.drawerBackdrop) closeDrawer();
  });

  function toggleSlip() {
    app.slipOpen = !app.slipOpen;
    el.slip.hidden = !app.slipOpen;
    render();
    if (app.slipOpen) {
      el.slipInput.value = '';
      setTimeout(() => el.slipInput.focus(), 20);
    }
  }
  function closeSlip() {
    app.slipOpen = false;
    el.slip.hidden = true;
  }
  el.slipCloseBtn.onclick = () => { closeSlip(); render(); };
  el.slipForm.onsubmit = (e) => {
    e.preventDefault();
    const text = el.slipInput.value.trim();
    if (!text) return;
    store.laterItems.unshift({ id: ++store.nextId, text });
    closeSlip();
    Sound.play('tick');
    render();
    toast('已存入稍后处理 · 计时未中断');
  };

  /* ---------- Fast 200ms Clock Update ---------- */
  function updateLiveClock() {
    const isBusy = app.state !== 'IDLE' && app.state !== 'BREAK_DONE';
    const rem = isBusy ? Math.max(0, app.targetSec - app.confirmedSec) : store.settings.focusMin * 60;
    const pct = isBusy ? Math.min(100, Math.max(0, (app.confirmedSec / Math.max(1, app.targetSec)) * 100)) : 0;

    el.filament.style.width = `${100 - pct}%`;

    const c = el.viewport.querySelector('[data-live-clock]');
    if (c) c.textContent = app.state === 'BREAK_DONE' ? '00:00' : fmtClock(rem);

    const fill = el.viewport.querySelector('[data-vernier-fill]');
    if (fill) fill.style.width = `${pct}%`;

    const needle = el.viewport.querySelector('[data-vernier-needle]');
    if (needle) needle.style.left = `${pct}%`;

    const rfill = el.viewport.querySelector('[data-rest-fill]');
    if (rfill) rfill.style.width = `${100 - pct}%`;

    const pn = el.viewport.querySelector('[data-live-pause]');
    if (pn && app.state === 'PAUSED') pn.textContent = `· ${fmtClock(app.pausedSec)}`;
  }

  /* ---------- Page Renderers ---------- */
  function render() {
    document.body.dataset.theme = store.settings.theme;
    const route = currentRoute();
    const effectiveSurface = route.view === 'home' ? app.surface : 'standard';

    el.win.dataset.surface = effectiveSurface;
    el.win.dataset.phase = app.state;
    el.win.classList.toggle('from-short', app.lastBreakKind === 'short');
    el.win.classList.toggle('from-long', app.lastBreakKind === 'long');
    el.win.classList.toggle('is-dimmed', effectiveSurface === 'capsule' && app.state === 'FOCUSING');

    let html = '';
    if (route.view === 'home') {
      if (effectiveSurface === 'capsule') html = renderCapsule();
      else if (effectiveSurface === 'rest') html = renderRest();
      else html = renderHome();
    } else if (route.view === 'tasks') {
      html = renderTasksPage();
    } else if (route.view === 'task-edit') {
      html = renderTaskEditPage(route.params.id);
    } else if (route.view === 'stats') {
      html = renderStatsPage();
    } else if (route.view === 'manual-log') {
      html = renderManualLogPage();
    } else if (route.view === 'session-detail') {
      html = renderSessionDetailPage(route.params.id);
    } else if (route.view === 'settings') {
      html = renderSettingsPage();
    }

    const animClass = app.navAnim === 'push' ? 'anim-push' : app.navAnim === 'pop' ? 'anim-pop' : 'anim-fade';
    el.viewport.innerHTML = `<div class="page-screen ${animClass}">${html}</div>`;
    app.navAnim = 'fade';
    bindPageForms(route);
    updateLiveClock();
  }

  function renderHome() {
    const task = app.currentTaskId ? getTask(app.currentTaskId) : null;
    const isRunning = app.state === 'FOCUSING';
    const isPaused = app.state === 'PAUSED';
    const isOver = app.state === 'OVERLEARNING';
    const isBusy = isRunning || isPaused || isOver;
    const rem = isBusy ? Math.max(0, app.targetSec - app.confirmedSec) : store.settings.focusMin * 60;

    // Today's quiet summary
    const todaySess = store.sessions.filter((s) => s.statDay === TODAY && s.kind === 'focus');
    const todayPomos = todaySess.reduce((a, b) => a + (b.pomoCredit || 0), 0);
    const todaySec = todaySess.filter((s) => s.status === 'completed' || s.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);

    let ticks = '';
    for (let i = 0; i <= 25; i++) ticks += `<i class="v-tick ${i % 5 === 0 ? 'major' : ''}"></i>`;

    let dots = '<span class="cycle-dots" title="长休息周期进度">';
    for (let i = 0; i < store.settings.cyclesPerLong; i++) {
      const cls = i < app.cycleIndex ? 'done' : (i === app.cycleIndex && isBusy ? 'active' : '');
      dots += `<i class="cycle-dot ${cls}"></i>`;
    }
    dots += '</span>';

    const statusText = isRunning ? '专注中'
      : isPaused ? '已暂停'
      : isOver ? '复盘收尾'
      : (store.settings.strictMode ? '就绪 · 严格' : '就绪');
    const ledCls = isRunning ? 'focusing' : (isPaused || isOver ? 'paused' : '');

    return `
      <header class="home-header" data-drag-handle>
        <div class="status-cluster">
          <span class="status-led ${ledCls}"></span>
          <span>${statusText}</span>
          ${isPaused ? `<span data-live-pause style="font-family:var(--font-mono);color:var(--amber)">· ${fmtClock(app.pausedSec)}</span>` : ''}
          ${dots}
        </div>
        <div class="home-header-tools">
          <button class="icon-btn" data-act="to-capsule" title="切换迷你悬浮胶囊" aria-label="切换迷你胶囊">
            <svg viewBox="0 0 20 20"><path d="M4 10h12M7 6h6M7 14h6"/></svg>
          </button>
          <button class="icon-btn ${store.settings.pinned ? 'is-active' : ''}" data-act="toggle-pin" title="${store.settings.pinned ? '已始终置顶' : '已贴回桌面'}" aria-label="置顶开关">
            <svg viewBox="0 0 20 20"><path d="M12.5 3.5l4 4-2.5 1-3.5 3.5v3L5 9.5h3l3.5-3.5zM7.5 12.5L3.5 16.5"/></svg>
          </button>
        </div>
      </header>

      <section class="home-hero">
        <button class="current-task-trigger ${!task ? 'is-empty' : ''}" data-act="open-switcher" title="点击切换当前任务">
          <span class="current-task-text">${task ? esc(task.name) : '自由专注 · 点击选择任务'}</span>
          <svg viewBox="0 0 20 20"><path d="M6 8l4 4 4-4"/></svg>
        </button>

        <div class="hero-clock" data-live-clock data-act="${!isBusy ? 'cycle-min' : ''}" title="${!isBusy ? '点击快捷切换专注时长' : ''}">
          ${fmtClock(rem)}
        </div>

        <div class="vernier-block">
          <div class="vernier-track" id="vernierTrack" title="${isBusy ? '专注进度' : '滚动微调专注时长'}">
            <div class="vernier-fill" data-vernier-fill style="width:0%"></div>
            <div class="vernier-ticks">${ticks}</div>
            <div class="vernier-needle" data-vernier-needle style="left:0%"></div>
          </div>
          <div class="vernier-nums">
            <span>00</span><span>05</span><span>10</span><span>15</span><span>20</span><span>${pad2(store.settings.focusMin)}</span>
          </div>
        </div>

        <div class="hero-actions">
          ${!isBusy ? `
            <button class="btn primary" data-act="start-focus">
              <svg viewBox="0 0 20 20" style="width:13px;height:13px;fill:currentColor;stroke:none"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
              开始专注
            </button>
          ` : isRunning ? `
            ${!store.settings.strictMode ? `<button class="btn subtle" data-act="pause-focus">暂停</button>` : ''}
            <button class="btn primary" data-act="finish-focus">完成</button>
            <button class="btn ghost" data-act="abort-focus">放弃</button>
            <button class="icon-btn ${app.slipOpen ? 'is-active' : ''}" data-act="toggle-slip" title="记下闪念或打断（不暂停计时）">
              <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
            </button>
          ` : isPaused ? `
            <button class="btn primary" data-act="resume-focus">继续专注</button>
            <button class="btn ghost" data-act="abort-focus">放弃</button>
          ` : `
            <button class="btn subtle" data-act="abort-focus">结束复盘</button>
          `}
        </div>

        ${isBusy && task && task.subs.length ? `
          <div class="active-step-peek">
            ${task.subs.map((s, idx) => `
              <div class="step-row ${s.done ? 'done' : ''}" data-act="toggle-sub" data-id="${task.id}" data-idx="${idx}">
                <span class="step-check">${s.done ? '✓' : ''}</span>
                <span>${esc(s.text)}</span>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </section>

      <div class="home-today-line">
        ${SVG_POMO}
        <span>今日 ${todayPomos} 番茄 · ${fmtDur(todaySec)}</span>
      </div>

      <nav class="home-nav" aria-label="主导航">
        <button class="home-nav-btn" data-act="goto" data-view="tasks">
          <svg viewBox="0 0 20 20"><path d="M4.5 6h11M4.5 10.5h11M4.5 15h7"/></svg>
          任务 <span class="nav-count">${openTasks().length}</span>
        </button>
        <button class="home-nav-btn" data-act="goto" data-view="stats">
          <svg viewBox="0 0 20 20"><path d="M4.5 15V9.5M10 15V5M15.5 15v-3.5"/></svg>
          记录
        </button>
        <button class="home-nav-btn" data-act="goto" data-view="settings">
          <svg viewBox="0 0 20 20"><path d="M4 6h4m4 0h4M4 14h8m4 0h0"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="14" r="2"/></svg>
          设置
        </button>
      </nav>
    `;
  }

  function renderCapsule() {
    const task = app.currentTaskId ? getTask(app.currentTaskId) : null;
    const isPaused = app.state === 'PAUSED';
    const isOver = app.state === 'OVERLEARNING';
    const isIdle = app.state === 'IDLE';
    const rem = isIdle ? store.settings.focusMin * 60 : Math.max(0, app.targetSec - app.confirmedSec);
    const ledCls = app.state === 'FOCUSING' ? 'focusing' : (isPaused || isOver ? 'paused' : '');

    return `
      <div class="capsule-bar" data-drag-handle>
        <span class="status-led ${ledCls}"></span>
        <span class="capsule-time" data-live-clock>${fmtClock(rem)}</span>
        <span class="capsule-task">${isOver ? '复盘 · ' : ''}${task ? esc(task.name) : '自由专注'}</span>

        <div class="capsule-tools">
          ${isIdle ? `
            <button class="icon-btn" data-act="start-focus" title="开始专注">
              <svg viewBox="0 0 20 20" style="fill:currentColor;stroke:none;width:13px;height:13px"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
            </button>
          ` : isPaused ? `
            <button class="icon-btn" data-act="resume-focus" title="继续专注">
              <svg viewBox="0 0 20 20" style="fill:currentColor;stroke:none;width:13px;height:13px"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
            </button>
          ` : (!store.settings.strictMode && app.state === 'FOCUSING') ? `
            <button class="icon-btn" data-act="pause-focus" title="暂停">
              <svg viewBox="0 0 20 20"><path d="M7 5v10M13 5v10"/></svg>
            </button>
          ` : ''}
          ${app.state === 'FOCUSING' ? `
            <button class="icon-btn" data-act="finish-focus" title="完成当前专注">
              <svg viewBox="0 0 20 20"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>
            </button>
          ` : ''}
          <button class="icon-btn" data-act="to-standard" title="展开回主界面">
            <svg viewBox="0 0 20 20"><path d="M7 4H4v3M13 16h3v-3M4 4l4.5 4.5M16 16l-4.5-4.5"/></svg>
          </button>
        </div>

        <button class="capsule-plus ${app.slipOpen ? 'is-open' : ''}" data-act="toggle-slip" title="记下闪念或打断（不暂停计时）">
          <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
        </button>
      </div>
    `;
  }

  function renderRest() {
    const isLong = app.state === 'LONG_BREAK' || (app.state === 'BREAK_DONE' && app.lastBreakKind === 'long');
    const isDone = app.state === 'BREAK_DONE';
    const rem = isDone ? 0 : Math.max(0, app.targetSec - app.confirmedSec);

    return `
      <div class="rest-screen ${isLong ? 'is-long' : ''}">
        <div class="rest-progress"><div class="rest-progress-fill" data-rest-fill style="width:100%"></div></div>
        <div class="rest-tide" aria-hidden="true"></div>
        <div class="rest-arc" aria-hidden="true"></div>

        <header class="rest-top" data-drag-handle>
          <span class="rest-label">
            <svg viewBox="0 0 20 20"><path d="M4 13c2.5-4 9.5-4 12 0"/><path d="M10 4v3M5.5 6.5l1.5 1.5M14.5 6.5L13 8"/></svg>
            ${isDone ? '休息已满' : isLong ? '长休息 · 深度恢复' : '短休息 · 放空片刻'}
          </span>
          <button class="back-btn" style="padding:0 8px;font-size:12px" data-act="to-standard" title="返回主界面">
            主界面
          </button>
        </header>

        <div class="rest-body">
          <div class="rest-clock" data-live-clock>${isDone ? '00:00' : fmtClock(rem)}</div>
          <div class="rest-copy">
            ${isDone
              ? '随时开启下一个专注周期'
              : isLong
                ? '离开座位走动一下，让思绪自然沉淀'
                : '移开视线远眺窗外，喝口水，不必惦记待办'}
          </div>
          ${isLong && !isDone ? `<div class="rest-badge"><span style="letter-spacing:3px">●●●●</span> 已完成一组 ${store.settings.cyclesPerLong} 番茄</div>` : ''}
        </div>

        <div class="rest-actions">
          ${isDone ? `
            <button class="btn rest-primary" data-act="start-focus">开始下一番茄</button>
            <button class="btn subtle" data-act="rest-to-idle">返回主页</button>
          ` : `
            <button class="btn subtle" data-act="extend-break" data-min="${isLong ? 5 : 2}">+${isLong ? 5 : 2} 分钟</button>
            <button class="btn ghost" data-act="skip-break">跳过休息</button>
          `}
        </div>
      </div>
    `;
  }

  /* ---------- PAGE 2: TASKS (Simple, User-Owned, Explicit Back) ---------- */
  function renderTasksPage() {
    const active = openTasks();
    const completed = doneTasks();

    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">任务</span>
        <div class="subpage-right">
          <button class="text-action" data-act="new-task-page">+ 新建</button>
        </div>
      </header>

      <div class="subpage-body">
        <form class="add-task-bar" id="taskQuickForm">
          <input type="text" id="taskQuickInput" placeholder="想学什么？输入后按回车直接添加…" maxlength="100" autocomplete="off" />
          <button type="submit" class="icon-btn" style="width:26px;height:26px" title="添加任务">
            <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
          </button>
        </form>

        ${active.length ? `
          <div class="task-list">
            ${active.map((t) => {
              const isCur = t.id === app.currentTaskId;
              const subInfo = t.subs.length ? `步骤 ${t.subs.filter((s) => s.done).length}/${t.subs.length}` : '';
              const pomoInfo = t.donePomo || t.actualSec >= 300
                ? `${t.donePomo ? `${t.donePomo} 番茄` : ''}${t.actualSec >= 300 ? ` · ${fmtDur(t.actualSec)}` : ''}`.replace(/^ · /, '')
                : '';
              return `
                <div class="task-item ${isCur ? 'is-selected' : ''}">
                  <button class="check-btn" data-act="toggle-task" data-id="${t.id}" title="标记完成"></button>
                  <div class="task-content" data-act="select-and-back" data-id="${t.id}" title="点击设为当前专注任务">
                    <div class="task-name">${esc(t.name)}</div>
                    <div class="task-submeta">
                      ${isCur ? '<span class="current-pill">当前专注</span>' : ''}
                      ${pomoInfo ? `<span>${pomoInfo}</span>` : ''}
                      ${subInfo ? `<span>${subInfo}</span>` : ''}
                    </div>
                  </div>
                  <div class="task-row-actions">
                    <button class="icon-btn" data-act="edit-task" data-id="${t.id}" title="编辑任务">
                      <svg viewBox="0 0 20 20" style="width:14px;height:14px"><path d="M13.5 3.5l3 3-9.5 9.5H4v-3z"/></svg>
                    </button>
                    <button class="icon-btn" data-act="delete-task" data-id="${t.id}" title="删除任务">
                      <svg viewBox="0 0 20 20" style="width:14px;height:14px"><path d="M4.5 6h11M8 6V4.5h4V6M6.5 6l.7 9.5h5.6l.7-9.5"/></svg>
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="empty-state">还没有学习任务<br/>在上方输入一件想做的事，随时开始专注</div>
        `}

        ${store.laterItems.length ? `
          <div class="section-fold">
            <button class="fold-btn" data-act="toggle-later-fold">
              ${app.showLaterTasks ? '▾' : '▸'} 稍后处理 (${store.laterItems.length})
            </button>
            ${app.showLaterTasks ? `
              <div class="task-list" style="margin-top:6px">
                ${store.laterItems.map((l) => `
                  <div class="task-item">
                    <div class="task-content"><div class="task-name" style="font-weight:400">${esc(l.text)}</div></div>
                    <button class="text-action" style="font-size:11.5px" data-act="later-to-task" data-id="${l.id}">转为任务</button>
                    <button class="icon-btn" data-act="later-remove" data-id="${l.id}" title="移除">${SVG_CLOSE}</button>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${completed.length ? `
          <div class="section-fold">
            <button class="fold-btn" data-act="toggle-done-fold">
              ${app.showDoneTasks ? '▾' : '▸'} 已完成 (${completed.length})
            </button>
            ${app.showDoneTasks ? `
              <div class="task-list" style="margin-top:6px">
                ${completed.map((t) => `
                  <div class="task-item is-done">
                    <button class="check-btn" data-act="toggle-task" data-id="${t.id}" title="恢复为未完成">✓</button>
                    <div class="task-content" data-act="edit-task" data-id="${t.id}">
                      <div class="task-name">${esc(t.name)}</div>
                    </div>
                    <button class="icon-btn" data-act="delete-task" data-id="${t.id}" title="删除">${SVG_CLOSE}</button>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }

  /* ---------- PAGE 2B: TASK EDIT (Level-2 Page -> Pops Back to Previous!) ---------- */
  function renderTaskEditPage(id) {
    const t = id ? getTask(id) : null;
    const isNew = !t;
    const stepsText = t ? t.subs.map((s) => s.text).join('\n') : '';

    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">${isNew ? '新建任务' : '编辑任务'}</span>
        <div class="subpage-right"></div>
      </header>

      <div class="subpage-body">
        <form class="form-stack" id="taskEditForm" data-id="${id || 0}">
          <div class="field-group">
            <label class="field-label" for="teName">任务名称</label>
            <input class="field-box" id="teName" value="${t ? esc(t.name) : ''}" placeholder="例如：精读操作系统的页表章节" maxlength="100" required />
          </div>

          <div class="field-group">
            <label class="field-label" for="teNote">备注（选填）</label>
            <textarea class="field-box" id="teNote" rows="2" placeholder="记录参考资料、页码或关键思路…">${t ? esc(t.note) : ''}</textarea>
          </div>

          <div class="field-group">
            <label class="field-label" for="teSubs">检查子步骤（选填，每行一项）</label>
            <textarea class="field-box" id="teSubs" rows="3" placeholder="每行写一个小步骤，专注时会轻巧呈现…">${esc(stepsText)}</textarea>
          </div>

          <div class="form-footer">
            <div>
              ${!isNew ? `<button type="button" class="btn danger-ghost" data-act="delete-task-and-back" data-id="${t.id}">删除任务</button>` : ''}
            </div>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn ghost" data-act="back">取消</button>
              <button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存</button>
            </div>
          </div>
        </form>
      </div>
    `;
  }

  /* ---------- PAGE 3: STATS & RECORDS (Dedicated Page, Minimal Visuals) ---------- */
  function renderStatsPage() {
    const focusSess = store.sessions.filter((s) => s.kind === 'focus');
    const todayFocus = focusSess.filter((s) => s.statDay === TODAY);
    const todaySec = todayFocus.filter((s) => s.status === 'completed' || s.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);
    const todayPomos = todayFocus.reduce((a, b) => a + (b.pomoCredit || 0), 0);
    const weekSec = focusSess.filter((s) => s.status === 'completed' || s.status === 'early_done').reduce((a, b) => a + b.actualSec, 0) + 18600; // sample prior week days + live

    const weekBars = [
      { day: '二', n: 4 },
      { day: '三', n: 6 },
      { day: '四', n: 3 },
      { day: '五', n: 5 },
      { day: '六', n: 0 },
      { day: '日', n: 4 },
      { day: '今', n: todayPomos, today: true }
    ];
    const maxN = Math.max(6, ...weekBars.map((b) => b.n));

    let contentHtml = '';
    if (app.statsSubTab === 'stats') {
      contentHtml = `
        <div class="stat-strip">
          <div>
            <div class="stat-num">${fmtDur(todaySec)}</div>
            <div class="stat-label">今日专注</div>
          </div>
          <div>
            <div class="stat-num">${fmtDur(weekSec)}</div>
            <div class="stat-label">本周累计</div>
          </div>
          <div>
            <div class="stat-num">${todayPomos}</div>
            <div class="stat-label">今日番茄</div>
          </div>
        </div>

        <div class="trend-section">
          <div class="trend-head">近 7 日番茄趋势 <span>单位：完整番茄</span></div>
          <div class="trend-bars">
            ${weekBars.map((b) => `
              <div class="t-col">
                <span class="t-val">${b.n || ''}</span>
                <div class="t-bar ${b.today ? 'today' : ''} ${b.n ? 'filled' : ''}" style="height:${Math.max(4, Math.round((b.n / maxN) * 64))}px"></div>
                <span class="t-day">${b.day}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else {
      const grouped = new Map();
      for (const s of focusSess) {
        if (!grouped.has(s.statDay)) grouped.set(s.statDay, []);
        grouped.get(s.statDay).push(s);
      }
      const tagMap = { completed: '完整', early_done: '提前结束', aborted: '已结束' };
      let rows = '';
      for (const [day, list] of grouped.entries()) {
        const dSec = list.filter((x) => x.status === 'completed' || x.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);
        rows += `
          <div class="day-divider">
            <strong>${dayLabel(day)}</strong>
            <span>${fmtDur(dSec)}</span>
          </div>
          ${list.map((s) => `
            <div class="log-row" data-act="open-session" data-id="${s.id}">
              <div class="log-main">
                <div class="log-title">${esc(s.taskTitle)}</div>
                <div class="log-meta">${s.startHM}–${s.endHM} · ${Math.max(1, Math.round(s.actualSec / 60))}m${s.pauseCount ? ` · 暂停 ${s.pauseCount} 次` : ''}</div>
                ${s.note ? `<div class="log-note-preview">${esc(s.note)}</div>` : ''}
              </div>
              <span class="log-tag ${s.source === 'manual' ? 'manual' : s.status}">
                ${s.source === 'manual' ? '补录' : tagMap[s.status] || s.status}
              </span>
            </div>
          `).join('')}
        `;
      }
      contentHtml = rows || '<div class="empty-state">还没有学习记录<br/>完成第一个番茄后会自动记录在这里</div>';
    }

    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">记录与统计</span>
        <div class="subpage-right">
          <button class="text-action" data-act="goto" data-view="manual-log">+ 补录</button>
        </div>
      </header>

      <div class="subpage-body">
        <div class="seg-tabs" role="tablist">
          <button class="seg-tab ${app.statsSubTab === 'stats' ? 'is-active' : ''}" data-act="stats-tab" data-val="stats">概览</button>
          <button class="seg-tab ${app.statsSubTab === 'records' ? 'is-active' : ''}" data-act="stats-tab" data-val="records">学习记录</button>
        </div>
        ${contentHtml}
      </div>
    `;
  }

  /* ---------- PAGE 3B: MANUAL LOG (Level-2 Page -> Pops Back to Stats!) ---------- */
  function renderManualLogPage() {
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">补录专注</span>
        <div class="subpage-right"></div>
      </header>

      <div class="subpage-body">
        <form class="form-stack" id="manualLogForm">
          <div class="field-group">
            <label class="field-label" for="mlTask">对应任务</label>
            <select class="field-box" id="mlTask">
              <option value="0">自由专注</option>
              ${store.tasks.map((t) => `<option value="${t.id}" ${t.id === app.currentTaskId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field-group">
            <label class="field-label" for="mlMin">实际专注时长（分钟）</label>
            <input class="field-box" type="number" id="mlMin" value="25" min="5" max="180" />
          </div>
          <div class="field-group">
            <label class="field-label" for="mlNote">备注（选填）</label>
            <input class="field-box" id="mlNote" placeholder="忘记开计时器时补充记录…" maxlength="80" />
          </div>
          <div class="form-footer">
            <span></span>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn ghost" data-act="back">取消</button>
              <button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存补录</button>
            </div>
          </div>
        </form>
      </div>
    `;
  }

  /* ---------- PAGE 3C: SESSION DETAIL (Level-2 Page -> Pops Back to Stats!) ---------- */
  function renderSessionDetailPage(id) {
    const s = store.sessions.find((x) => x.id === id);
    if (!s) return `<div class="empty-state">记录不存在</div>`;
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">记录详情</span>
        <div class="subpage-right"></div>
      </header>

      <div class="subpage-body">
        <form class="form-stack" id="sessionDetailForm" data-id="${s.id}">
          <div style="padding-bottom:10px;border-bottom:1px solid var(--border-hairline)">
            <div style="font-size:14.5px;font-weight:600;color:var(--ink-primary)">${esc(s.taskTitle)}</div>
            <div class="log-meta" style="margin-top:6px">
              ${dayLabel(s.statDay)} · ${s.startHM}–${s.endHM} · 实际专注 ${Math.max(1, Math.round(s.actualSec / 60))} 分钟
              ${s.pauseCount ? ` · 暂停 ${s.pauseCount} 次 (${Math.round(s.pausedSec / 60)}m)` : ''}
            </div>
          </div>
          <div class="field-group">
            <label class="field-label" for="sdNote">学习备注</label>
            <textarea class="field-box" id="sdNote" rows="3" placeholder="顺手记下本段专注的收获或卡点…">${esc(s.note)}</textarea>
          </div>
          <div class="form-footer">
            <button type="button" class="btn danger-ghost" data-act="delete-session" data-id="${s.id}">删除记录</button>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn ghost" data-act="back">取消</button>
              <button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存</button>
            </div>
          </div>
        </form>
      </div>
    `;
  }

  /* ---------- PAGE 4: SETTINGS (Dedicated Page, Clean Groups, Explicit Back) ---------- */
  function renderSettingsPage() {
    const s = store.settings;
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">设置</span>
        <div class="subpage-right"></div>
      </header>

      <div class="subpage-body">
        <div class="set-group">
          <div class="set-group-label">番茄周期</div>
          ${[
            ['focusMin', '专注时长', '默认 25 分钟', '分', 5, 10, 60],
            ['shortBreakMin', '短休息时长', '默认 5 分钟', '分', 1, 1, 15],
            ['longBreakMin', '长休息时长', '默认 20 分钟', '分', 5, 10, 45],
            ['cyclesPerLong', '长休息周期', '完成指定番茄数进入长休', '轮', 1, 2, 8]
          ].map(([k, name, desc, unit, step, min, max]) => `
            <div class="set-row">
              <div><div class="set-name">${name}</div><div class="set-desc">${desc}</div></div>
              <div class="stepper">
                <button data-act="set-num" data-key="${k}" data-delta="${-step}" data-min="${min}" data-max="${max}">−</button>
                <span>${s[k]}${unit}</span>
                <button data-act="set-num" data-key="${k}" data-delta="${step}" data-min="${min}" data-max="${max}">+</button>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="set-group">
          <div class="set-group-label">专注规则</div>
          <div class="set-row">
            <div><div class="set-name">专注模式</div><div class="set-desc">严格模式禁止中途暂停</div></div>
            <div class="mini-seg">
              <button class="${!s.strictMode ? 'is-active' : ''}" data-act="set-strict" data-val="0">温和</button>
              <button class="${s.strictMode ? 'is-active' : ''}" data-act="set-strict" data-val="1">严格</button>
            </div>
          </div>
          <div class="set-row">
            <div><div class="set-name">专注结束自动休息</div><div class="set-desc">保护专注与休息的节奏交替</div></div>
            <button class="toggle ${s.autoEnterBreak ? 'is-on' : ''}" data-act="toggle-set" data-key="autoEnterBreak"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">休息结束自动下一轮</div><div class="set-desc">默认关闭，防止离座空转</div></div>
            <button class="toggle ${s.autoStartFocus ? 'is-on' : ''}" data-act="toggle-set" data-key="autoStartFocus"></button>
          </div>
        </div>

        <div class="set-group">
          <div class="set-group-label">外观与桌面行为</div>
          <div class="set-row">
            <div><div class="set-name">主题</div><div class="set-desc">晨纸（日间）/ 夜墨（夜间）</div></div>
            <div class="mini-seg">
              <button class="${s.theme === 'day' ? 'is-active' : ''}" data-act="set-theme" data-val="day">晨纸</button>
              <button class="${s.theme === 'night' ? 'is-active' : ''}" data-act="set-theme" data-val="night">夜墨</button>
            </div>
          </div>
          <div class="set-row">
            <div><div class="set-name">提示音与通知</div><div class="set-desc">阶段切换时播放清脆轻铃</div></div>
            <button class="toggle ${s.sound ? 'is-on' : ''}" data-act="toggle-set" data-key="sound"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">专注时自动收为胶囊</div><div class="set-desc">减少桌面遮挡，随时可展开</div></div>
            <button class="toggle ${s.autoCapsule ? 'is-on' : ''}" data-act="toggle-set" data-key="autoCapsule"></button>
          </div>
          <div class="set-row">
            <div><div class="set-name">始终置顶悬浮</div><div class="set-desc">关闭后窗口贴回桌面底层</div></div>
            <button class="toggle ${s.pinned ? 'is-on' : ''}" data-act="toggle-set" data-key="pinned"></button>
          </div>
        </div>
      </div>
    `;
  }

  /* ---------- Bind Page-Specific Forms & Wheel ---------- */
  function bindPageForms(route) {
    const vt = document.getElementById('vernierTrack');
    if (vt && app.state === 'IDLE') {
      vt.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 5 : -5;
        store.settings.focusMin = Math.min(60, Math.max(10, store.settings.focusMin + delta));
        app.targetSec = store.settings.focusMin * 60;
        render();
      }, { passive: false });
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
        Sound.play('tick');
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
            const old = new Map(t.subs.map((s) => [s.text, s.done]));
            t.name = name;
            t.note = note;
            t.subs = lines.map((text) => ({ text, done: !!old.get(text) }));
          }
        } else {
          const nt = { id: ++store.nextId, name, note, subs: lines.map((text) => ({ text, done: false })), donePomo: 0, actualSec: 0, done: false };
          store.tasks.unshift(nt);
          if (!app.currentTaskId) app.currentTaskId = nt.id;
        }
        Sound.play('tick');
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
        Sound.play('tick');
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
        Sound.play('tick');
        popView();
        toast('备注已更新');
      };
    }
  }

  /* ---------- Delegated Action Router ---------- */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = Number(btn.dataset.id || 0);

    switch (act) {
      case 'back':
        popView();
        break;
      case 'goto':
        pushView(btn.dataset.view);
        break;
      case 'open-switcher':
        openSwitcherDrawer();
        break;
      case 'pick-current':
        app.currentTaskId = id;
        closeDrawer();
        Sound.play('tick');
        render();
        break;
      case 'start-focus':
        startFocus();
        break;
      case 'pause-focus':
        pauseFocus();
        break;
      case 'resume-focus':
        resumeFocus();
        break;
      case 'finish-focus':
        finishActiveFocus();
        break;
      case 'abort-focus':
        abortFocus();
        break;
      case 'to-capsule':
        app.navStack = [{ view: 'home', params: {} }];
        app.surface = 'capsule';
        render();
        break;
      case 'to-standard':
        app.surface = 'standard';
        render();
        break;
      case 'toggle-slip':
        toggleSlip();
        break;
      case 'toggle-pin':
        store.settings.pinned = !store.settings.pinned;
        render();
        toast(store.settings.pinned ? '已始终置顶' : '已贴回桌面');
        break;
      case 'cycle-min': {
        if (app.state !== 'IDLE') break;
        const list = [15, 25, 35, 45];
        store.settings.focusMin = list[(list.indexOf(store.settings.focusMin) + 1) % list.length];
        app.targetSec = store.settings.focusMin * 60;
        Sound.play('tick');
        render();
        break;
      }
      case 'toggle-sub': {
        const t = getTask(id);
        const s = t?.subs[Number(btn.dataset.idx)];
        if (s) { s.done = !s.done; Sound.play('tick'); render(); }
        break;
      }
      case 'extend-break':
        app.targetSec += Number(btn.dataset.min || 2) * 60;
        Sound.play('tick');
        render();
        toast(`已延长 +${btn.dataset.min} 分钟`);
        break;
      case 'skip-break':
        skipBreak();
        break;
      case 'rest-to-idle':
        app.state = 'IDLE';
        app.surface = 'standard';
        render();
        break;
      case 'new-task-page':
        pushView('task-edit', { id: 0 });
        break;
      case 'edit-task':
        pushView('task-edit', { id });
        break;
      case 'select-and-back':
        app.currentTaskId = id;
        Sound.play('tick');
        popView();
        toast('已切换当前专注任务');
        break;
      case 'toggle-task': {
        const t = getTask(id);
        if (t) { t.done = !t.done; Sound.play('tick'); currentTask(); render(); }
        break;
      }
      case 'delete-task': {
        store.tasks = store.tasks.filter((t) => t.id !== id);
        if (app.currentTaskId === id) currentTask();
        Sound.play('tick');
        render();
        toast('已删除任务');
        break;
      }
      case 'delete-task-and-back': {
        store.tasks = store.tasks.filter((t) => t.id !== id);
        if (app.currentTaskId === id) currentTask();
        Sound.play('tick');
        popView();
        toast('已删除任务');
        break;
      }
      case 'toggle-done-fold':
        app.showDoneTasks = !app.showDoneTasks;
        render();
        break;
      case 'toggle-later-fold':
        app.showLaterTasks = !app.showLaterTasks;
        render();
        break;
      case 'later-to-task': {
        const idx = store.laterItems.findIndex((x) => x.id === id);
        if (idx >= 0) {
          const item = store.laterItems.splice(idx, 1)[0];
          store.tasks.unshift({ id: ++store.nextId, name: item.text, note: '', subs: [], donePomo: 0, actualSec: 0, done: false });
          Sound.play('tick');
          render();
          toast('已转为正式任务');
        }
        break;
      }
      case 'later-remove':
        store.laterItems = store.laterItems.filter((x) => x.id !== id);
        render();
        break;
      case 'stats-tab':
        app.statsSubTab = btn.dataset.val;
        render();
        break;
      case 'open-session':
        pushView('session-detail', { id });
        break;
      case 'delete-session':
        store.sessions = store.sessions.filter((s) => s.id !== id);
        popView();
        toast('已删除记录');
        break;
      case 'set-num': {
        const k = btn.dataset.key;
        store.settings[k] = Math.min(Number(btn.dataset.max), Math.max(Number(btn.dataset.min), store.settings[k] + Number(btn.dataset.delta)));
        if (k === 'focusMin' && app.state === 'IDLE') app.targetSec = store.settings.focusMin * 60;
        render();
        break;
      }
      case 'set-strict':
        store.settings.strictMode = btn.dataset.val === '1';
        render();
        break;
      case 'toggle-set':
        store.settings[btn.dataset.key] = !store.settings[btn.dataset.key];
        render();
        break;
      case 'set-theme':
        store.settings.theme = btn.dataset.val;
        render();
        break;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!el.modalOverlay.hidden) closeModal();
      else if (app.drawerOpen) closeDrawer();
      else if (app.slipOpen) { closeSlip(); render(); }
      else if (app.navStack.length > 1) popView();
    }
  });

  /* ---------- Free Window Dragging ---------- */
  let drag = null;
  el.win.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('[data-drag-handle]') || e.target.closest('button,input')) return;
    const r = el.win.getBoundingClientRect();
    drag = { sx: e.clientX, sy: e.clientY, left: r.left, top: r.top };
    el.win.style.right = 'auto';
    el.win.style.left = `${r.left}px`;
    el.win.style.top = `${r.top}px`;
    el.win.setPointerCapture(e.pointerId);
  });
  el.win.addEventListener('pointermove', (e) => {
    if (!drag) return;
    el.win.style.left = `${Math.max(12, Math.min(window.innerWidth - 160, drag.left + (e.clientX - drag.sx)))}px`;
    el.win.style.top = `${Math.max(12, Math.min(window.innerHeight - 60, drag.top + (e.clientY - drag.sy)))}px`;
  });
  el.win.addEventListener('pointerup', () => { drag = null; });

  /* ---------- External Prototype Verification Controls ---------- */
  document.getElementById('sbThemeBtn').onclick = () => {
    store.settings.theme = store.settings.theme === 'day' ? 'night' : 'day';
    render();
  };
  document.querySelectorAll('[data-speed]').forEach((b) => {
    b.onclick = () => {
      app.speed = Number(b.dataset.speed);
      document.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('active', x === b));
      toast(`时间倍速 ${app.speed}×`);
    };
  });
  document.getElementById('sbNearEnd').onclick = () => {
    if (app.state === 'FOCUSING' || app.state === 'OVERLEARNING' || app.state === 'SHORT_BREAK' || app.state === 'LONG_BREAK') {
      app.confirmedSec = Math.max(0, app.targetSec - 5);
      updateLiveClock();
      toast('已推进至剩余 5 秒');
    } else {
      toast('请先开始专注或休息');
    }
  };
  document.getElementById('sbShortBreak').onclick = () => enterBreak('short');
  document.getElementById('sbLongBreak').onclick = () => {
    app.cycleIndex = store.settings.cyclesPerLong;
    enterBreak('long');
  };

  /* ---------- Direct URL Scene Presets for Automated Screenshot Audit ---------- */
  function applyPreset() {
    const p = new URLSearchParams(window.location.search);
    const sc = p.get('scene');
    if (!sc) return;
    suppressToast = true;
    if (p.get('theme') === 'night') store.settings.theme = 'night';
    switch (sc) {
      case 'home': break;
      case 'home_focus':
        store.settings.autoCapsule = false;
        startFocus(1);
        app.confirmedSec = 420;
        break;
      case 'capsule':
        startFocus(1);
        app.confirmedSec = 420;
        app.surface = 'capsule';
        app.slipOpen = true;
        el.slip.hidden = false;
        break;
      case 'rest_short':
        enterBreak('short');
        app.confirmedSec = 70;
        break;
      case 'rest_long':
        app.cycleIndex = store.settings.cyclesPerLong;
        enterBreak('long');
        app.confirmedSec = 190;
        break;
      case 'tasks':
        pushView('tasks');
        break;
      case 'task_edit':
        pushView('tasks');
        pushView('task-edit', { id: 1 });
        break;
      case 'stats':
        pushView('stats');
        app.statsSubTab = 'stats';
        break;
      case 'records':
        pushView('stats');
        app.statsSubTab = 'records';
        break;
      case 'settings':
        pushView('settings');
        break;
    }
    render();
    updateLiveClock();
    suppressToast = false;
  }

  render();
  applyPreset();
})();
