/* ==========================================================================
   FloatTodo · 墨刻时仪 (Atelier Chronometer)
   Single Source of Truth State Machine & Interactive Prototype Engine
   Strictly aligned with v2.1 Specification (25/5/20/4, Early Done 5-Dim Split,
   Decoupled Interruption/Pause/Abort, Crash Recovery, Non-Judgmental Telemetry)
   ========================================================================== */

(() => {
  'use strict';

  /* ---------- Sound Synthesizer (Mirrors Win32 winmm.lib zero-asset PCM) ---------- */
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
          // Warm bronze desk bell harmonic
          [528, 1056, 1584].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now);
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.exponentialRampToValueAtTime(0.11 / (i + 1), now + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + (i === 0 ? 1.8 : 0.9));
            osc.connect(gain).connect(ctx.destination);
            osc.start(now);
            osc.stop(now + 1.9);
          });
        } else if (type === 'tick') {
          // Subtle tactile mechanical click
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(760, now);
          osc.frequency.exponentialRampToValueAtTime(220, now + 0.035);
          gain.gain.setValueAtTime(0.055, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
          osc.connect(gain).connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.045);
        } else if (type === 'rest') {
          // Soft two-note celadon chime
          [396, 528].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            const t = now + idx * 0.14;
            osc.frequency.setValueAtTime(freq, t);
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
            osc.connect(gain).connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 1.35);
          });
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
  const fmtDuration = (sec) => {
    const m = Math.round(sec / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h}h ${r}m` : `${h}h`;
  };
  const todayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  };
  const formatDayLabel = (dayKey) => {
    const s = String(dayKey);
    const t = todayKey();
    if (s === t) return '今天';
    return `${Number(s.slice(4, 6))}月${Number(s.slice(6, 8))}日`;
  };
  const nowHM = () => {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };

  /* ---------- Initial Realistic Study Data ---------- */
  const TODAY = Number(todayKey());
  const YESTERDAY = TODAY - 1;

  const store = {
    categories: ['Java后端', 'RAG项目', '操作系统', '英语', '毕业设计'],
    settings: {
      focusMin: 25,
      shortBreakMin: 5,
      longBreakMin: 20,
      cyclesPerLong: 4,
      dailyBudget: 8,
      strictMode: false,        // false=温和模式, true=严格模式
      autoEnterBreak: true,
      autoStartFocus: false,    // v2.1 default: NEVER auto-start next focus
      autoCapsule: true,        // Auto morph to capsule on focus start
      sound: true,
      theme: 'day',             // 'day' | 'night'
      pinned: true
    },
    tasks: [
      {
        id: 101,
        pool: 0, // Today
        name: '调通 LangChain Agent 工具调用链路',
        cat: 1,
        estPomo: 4,
        donePomo: 2,
        actualSec: 3000, // 50m (2 full)
        done: false,
        archived: false,
        deadline: '',
        subs: [
          { text: '梳理 Tool Calling Schema 与回退策略', done: true },
          { text: '跑通本地 Reranker 混合检索 Demo', done: false },
          { text: '补充超时重试单元测试', done: false }
        ]
      },
      {
        id: 102,
        pool: 0,
        name: '精读操作系统虚拟内存与页表机制',
        cat: 2,
        estPomo: 2,
        donePomo: 1,
        actualSec: 2580, // 1 full (25m) + 1 early_done (18m)
        done: false,
        archived: false,
        deadline: '',
        subs: []
      },
      {
        id: 103,
        pool: 0,
        name: 'JVM 垃圾回收器 G1 调优笔记整理',
        cat: 0,
        estPomo: 2,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        deadline: '',
        subs: []
      },
      {
        id: 104,
        pool: 0,
        name: '英语高频学术词 50 个 + 精听 1 篇',
        cat: 3,
        estPomo: 1,
        donePomo: 1,
        actualSec: 1500,
        done: true,
        archived: false,
        deadline: '',
        subs: []
      },
      // Activity Inventory (pool = 1)
      {
        id: 201,
        pool: 1,
        name: 'RAG 知识库分块策略与召回率对比实验',
        cat: 1,
        estPomo: 6,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        deadline: '01月05日',
        subs: []
      },
      {
        id: 202,
        pool: 1,
        name: 'Java 并发编程：AQS 与线程池源码通读',
        cat: 0,
        estPomo: 4,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        deadline: '01月08日',
        subs: []
      },
      {
        id: 203,
        pool: 1,
        name: '毕业设计开题报告第三章系统架构图',
        cat: 4,
        estPomo: 3,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        deadline: '01月12日',
        subs: []
      },
      {
        id: 204,
        pool: 1,
        name: '整理考研/秋招操作系统高频问答题',
        cat: 2,
        estPomo: 2,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        deadline: '',
        subs: []
      },
      // Later Inbox (pool = 2)
      {
        id: 301,
        pool: 2,
        name: '16:30 回复导师邮件确认组会 PPT',
        cat: 4,
        kind: 'external',
        estPomo: 1,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        subs: []
      },
      {
        id: 302,
        pool: 2,
        name: '查一下 BGE-M3 在中文长文档的量化显存占用',
        cat: 1,
        kind: 'internal',
        estPomo: 1,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        subs: []
      }
    ],
    sessions: [
      {
        id: 1,
        taskId: 101,
        taskTitleSnapshot: '调通 LangChain Agent 工具调用链路',
        categoryNameSnapshot: 'RAG项目',
        kind: 'focus',
        startHM: '09:10',
        endHM: '09:35',
        statDay: TODAY,
        plannedSec: 1500,
        actualSec: 1500,
        pausedSec: 0,
        pauseCount: 0,
        interruptionCount: 1,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: '厘清了 JSON Schema 输出约束边界'
      },
      {
        id: 2,
        taskId: 101,
        taskTitleSnapshot: '调通 LangChain Agent 工具调用链路',
        categoryNameSnapshot: 'RAG项目',
        kind: 'focus',
        startHM: '09:42',
        endHM: '10:09',
        statDay: TODAY,
        plannedSec: 1500,
        actualSec: 1500,
        pausedSec: 120,
        pauseCount: 1,
        interruptionCount: 0,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: '中途接了 2 分钟快递电话，回来跑通基础调用'
      },
      {
        id: 3,
        taskId: 102,
        taskTitleSnapshot: '精读操作系统虚拟内存与页表机制',
        categoryNameSnapshot: '操作系统',
        kind: 'focus',
        startHM: '10:30',
        endHM: '10:48',
        statDay: TODAY,
        plannedSec: 1500,
        actualSec: 1080, // 18m early_done -> real minutes kept, +0 full pomo
        pausedSec: 0,
        pauseCount: 0,
        interruptionCount: 1,
        pomoCredit: 0,
        status: 'early_done',
        source: 'timer',
        note: '提前读完多级页表章节，保留真实 18 分钟专注'
      },
      {
        id: 4,
        taskId: 104,
        taskTitleSnapshot: '英语高频学术词 50 个 + 精听 1 篇',
        categoryNameSnapshot: '英语',
        kind: 'focus',
        startHM: '13:30',
        endHM: '13:55',
        statDay: TODAY,
        plannedSec: 1500,
        actualSec: 1500,
        pausedSec: 0,
        pauseCount: 0,
        interruptionCount: 0,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: ''
      },
      {
        id: 5,
        taskId: 202,
        taskTitleSnapshot: 'Java 并发编程：AQS 与线程池源码通读',
        categoryNameSnapshot: 'Java后端',
        kind: 'focus',
        startHM: '20:05',
        endHM: '20:30',
        statDay: YESTERDAY,
        plannedSec: 1500,
        actualSec: 1500,
        pausedSec: 0,
        pauseCount: 0,
        interruptionCount: 0,
        pomoCredit: 1,
        status: 'completed',
        source: 'timer',
        note: '画出 ReentrantLock 公平/非公平锁抢占流程'
      }
    ],
    dailySummary: '',
    nextId: 400
  };

  /* ---------- Single Source of Truth: Pomodoro Engine ---------- */
  const engine = {
    state: 'IDLE',           // IDLE | FOCUSING | PAUSED | OVERLEARNING | SHORT_BREAK | LONG_BREAK | BREAK_DONE | RECOVERY_PENDING
    surface: 'standard',     // standard | capsule | rest
    pinnedTaskId: 101,
    cycleIndex: 2,           // Completed full Pomodoros toward 4-cycle long break
    targetSec: 1500,
    confirmedSec: 0,         // Monotonically confirmed elapsed active seconds
    pausedSec: 0,
    pauseCount: 0,
    interruptionCount: 0,
    sessionStartHM: '',
    lastBreakKind: 'short',  // 'short' | 'long'
    lastSessionId: 0,
    recoveryInfo: null,      // { taskId, confirmedSec, crashAtHM, vacuumMin, reason }
    speedMultiplier: 1,      // 1x real time or 30x demo
    lastTickPerf: 0,
    tickHandle: null,

    // UI transient view state
    folioTab: null,          // null | 'inventory' | 'records' | 'insights' | 'settings'
    invFilter: -1,
    recFilter: 'all',
    showLater: false,
    showDone: false,
    restShowLater: false,
    composeEst: 1,
    invComposeEst: 2,
    invComposeCat: 1,
    slipOpen: false,
    slipKind: 'internal',
    lastNoteSaved: false
  };

  /* ---------- DOM References ---------- */
  const el = {
    assembly: document.getElementById('appAssembly'),
    win: document.getElementById('floatWindow'),
    inner: document.getElementById('windowInner'),
    filament: document.getElementById('capsuleFilamentFill'),
    folio: document.getElementById('folioSheet'),
    folioTabs: document.getElementById('folioTabs'),
    folioBody: document.getElementById('folioBody'),
    closeFolioBtn: document.getElementById('closeFolioBtn'),
    slip: document.getElementById('interruptionSlip'),
    slipForm: document.getElementById('slipForm'),
    slipInput: document.getElementById('slipInput'),
    slipMark: document.getElementById('slipMark'),
    slipKindBtn: document.getElementById('slipKindBtn'),
    overlay: document.getElementById('sheetOverlay'),
    sheetCard: document.getElementById('sheetCard'),
    toast: document.getElementById('toastPill')
  };

  /* Custom Crisp Geometric Pomodoro Seal SVG (Replaces OS color emoji everywhere) */
  const POMO_SVG = '<svg class="pomo-mark" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.8" width="11.6" height="10" rx="3.2" fill="currentColor" stroke="none" opacity="0.9"/><path d="M8 1.5v2.4M5.8 2.8c1 .6 3.4.6 4.4 0" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>';

  let toastTimer = null;
  let suppressToast = false;
  function showToast(msg) {
    if (suppressToast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2500);
  }

  /* ---------- State Helpers ---------- */
  function getTask(id) {
    return store.tasks.find((t) => t.id === id) || null;
  }
  function getTodayTasks() {
    return store.tasks.filter((t) => t.pool === 0 && !t.archived);
  }
  function getInventoryTasks() {
    return store.tasks.filter((t) => t.pool === 1 && !t.archived);
  }
  function getLaterTasks() {
    return store.tasks.filter((t) => t.pool === 2 && !t.done);
  }
  function ensurePinnedTask() {
    const cur = getTask(engine.pinnedTaskId);
    if (cur && cur.pool === 0 && !cur.done) return cur;
    const first = getTodayTasks().find((t) => !t.done);
    engine.pinnedTaskId = first ? first.id : 0;
    return first || null;
  }

  /* ---------- Core Engine Transitions ---------- */
  function startTickLoop() {
    if (engine.tickHandle) return;
    engine.lastTickPerf = performance.now();
    engine.tickHandle = setInterval(() => {
      const now = performance.now();
      const dtSec = ((now - engine.lastTickPerf) / 1000) * engine.speedMultiplier;
      engine.lastTickPerf = now;

      if (engine.state === 'FOCUSING' || engine.state === 'OVERLEARNING' || engine.state === 'SHORT_BREAK' || engine.state === 'LONG_BREAK') {
        engine.confirmedSec += dtSec;
        if (engine.confirmedSec >= engine.targetSec) {
          engine.confirmedSec = engine.targetSec;
          onPhaseZero();
        } else {
          updateLiveClockDOM();
        }
      } else if (engine.state === 'PAUSED') {
        engine.pausedSec += dtSec;
        updateLiveClockDOM();
      }
    }, 200);
  }

  function stopTickLoop() {
    if (engine.tickHandle) {
      clearInterval(engine.tickHandle);
      engine.tickHandle = null;
    }
  }

  function startFocus(taskId = engine.pinnedTaskId) {
    if (taskId) engine.pinnedTaskId = taskId;
    engine.state = 'FOCUSING';
    engine.targetSec = store.settings.focusMin * 60;
    engine.confirmedSec = 0;
    engine.pausedSec = 0;
    engine.pauseCount = 0;
    engine.interruptionCount = 0;
    engine.sessionStartHM = nowHM();
    engine.lastNoteSaved = false;
    engine.restShowLater = false;
    engine.surface = store.settings.autoCapsule ? 'capsule' : 'standard';
    Sound.play('tick');
    startTickLoop();
    renderAll();
    const t = getTask(engine.pinnedTaskId);
    showToast(t ? `开始专注：${t.name}` : '开始自由专注');
  }

  function pauseFocus() {
    if (engine.state !== 'FOCUSING') return;
    if (store.settings.strictMode) {
      showToast('严格模式下不可暂停，仅可放弃本次番茄');
      return;
    }
    engine.state = 'PAUSED';
    engine.pauseCount += 1;
    Sound.play('tick');
    renderAll();
  }

  function resumeFocus() {
    if (engine.state !== 'PAUSED') return;
    engine.state = 'FOCUSING';
    engine.lastTickPerf = performance.now();
    Sound.play('tick');
    renderAll();
  }

  function recordSession(kind, status, actualSec, pomoCredit, source = 'timer', overrideTask = null, note = '') {
    const t = overrideTask || getTask(engine.pinnedTaskId);
    const id = ++store.nextId;
    const entry = {
      id,
      taskId: t ? t.id : 0,
      taskTitleSnapshot: t ? t.name : '自由专注',
      categoryNameSnapshot: t ? store.categories[t.cat] : '自由专注',
      kind,
      startHM: engine.sessionStartHM || nowHM(),
      endHM: nowHM(),
      statDay: TODAY,
      plannedSec: Math.round(engine.targetSec),
      actualSec: Math.round(actualSec),
      pausedSec: Math.round(engine.pausedSec),
      pauseCount: engine.pauseCount,
      interruptionCount: engine.interruptionCount,
      pomoCredit,
      status,
      source,
      note
    };
    store.sessions.unshift(entry);
    engine.lastSessionId = id;

    // Update task telemetry strictly according to v2.1 rules
    if (t && kind === 'focus') {
      if (status === 'completed') {
        t.donePomo += pomoCredit;
        t.actualSec += Math.round(actualSec);
      } else if (status === 'early_done') {
        // Real minutes kept; full pomo count +0
        t.actualSec += Math.round(actualSec);
      }
    }
    return entry;
  }

  function onPhaseZero() {
    if (engine.state === 'FOCUSING' || engine.state === 'OVERLEARNING') {
      recordSession('focus', 'completed', engine.targetSec, 1);
      engine.cycleIndex += 1;
      Sound.play('chime');
      closeSlip();

      const isLong = engine.cycleIndex >= store.settings.cyclesPerLong;
      if (store.settings.autoEnterBreak) {
        enterBreak(isLong ? 'long' : 'short');
      } else {
        engine.state = 'IDLE';
        engine.surface = 'standard';
        stopTickLoop();
        renderAll();
        showToast('已完成 1 个完整番茄！');
      }
    } else if (engine.state === 'SHORT_BREAK' || engine.state === 'LONG_BREAK') {
      const wasLong = engine.state === 'LONG_BREAK';
      recordSession(wasLong ? 'long_break' : 'short_break', 'completed', engine.targetSec, 0);
      if (wasLong) engine.cycleIndex = 0;
      engine.lastBreakKind = wasLong ? 'long' : 'short';
      Sound.play('rest');

      if (store.settings.autoStartFocus) {
        startFocus();
      } else {
        engine.state = 'BREAK_DONE';
        engine.surface = 'rest';
        stopTickLoop();
        renderAll();
      }
    }
  }

  function enterBreak(kind) {
    engine.lastBreakKind = kind;
    engine.state = kind === 'long' ? 'LONG_BREAK' : 'SHORT_BREAK';
    engine.surface = 'rest';
    engine.targetSec = (kind === 'long' ? store.settings.longBreakMin : store.settings.shortBreakMin) * 60;
    engine.confirmedSec = 0;
    engine.pausedSec = 0;
    engine.pauseCount = 0;
    engine.interruptionCount = 0;
    engine.sessionStartHM = nowHM();
    engine.restShowLater = false;
    startTickLoop();
    renderAll();
  }

  function extendBreak(extraMin) {
    if (engine.state !== 'SHORT_BREAK' && engine.state !== 'LONG_BREAK') return;
    engine.targetSec += extraMin * 60;
    Sound.play('tick');
    renderAll();
    showToast(`休息已延长 +${extraMin} 分钟`);
  }

  function skipBreak(startNext = false) {
    if (engine.state !== 'SHORT_BREAK' && engine.state !== 'LONG_BREAK') return;
    const wasLong = engine.state === 'LONG_BREAK';
    recordSession(wasLong ? 'long_break' : 'short_break', 'skipped', engine.confirmedSec, 0);
    if (wasLong) engine.cycleIndex = 0;
    // Silent record, zero scolding!
    if (startNext) {
      startFocus();
    } else {
      engine.state = 'IDLE';
      engine.surface = 'standard';
      stopTickLoop();
      renderAll();
    }
  }

  function abortFocus() {
    if (engine.state !== 'FOCUSING' && engine.state !== 'PAUSED' && engine.state !== 'OVERLEARNING') return;
    recordSession('focus', 'aborted', engine.confirmedSec, 0);
    engine.state = 'IDLE';
    engine.surface = 'standard';
    engine.confirmedSec = 0;
    closeSlip();
    stopTickLoop();
    renderAll();
    showToast('已放弃本次番茄（未计入有效番茄数）');
  }

  /* Early Task Completion while Focusing (Strict v2.1 5-Dim Split) */
  function handleCompleteActiveTask() {
    const t = getTask(engine.pinnedTaskId);
    if (!t) return;
    const elapsed = Math.floor(engine.confirmedSec);

    if (elapsed < 300) {
      // < 5 minutes: task done, pomodoro aborted (+0 pomo, +0 cycle)
      t.done = true;
      recordSession('focus', 'aborted', elapsed, 0, 'timer', t);
      engine.state = 'IDLE';
      engine.surface = 'standard';
      engine.confirmedSec = 0;
      closeSlip();
      stopTickLoop();
      ensurePinnedTask();
      renderAll();
      showToast('任务已完成 · 本次未满 5 分钟已作废');
      return;
    }

    // >= 5 minutes: present crisp, honest 2-option modal
    const mins = Math.round(elapsed / 60);
    const remMins = Math.max(1, Math.ceil((engine.targetSec - elapsed) / 60));
    openModal(`
      <h3>任务已完成</h3>
      <p>你已专注 <strong>${mins} 分钟</strong>（距满周期还剩 ${remMins} 分钟）。请选择如何处理当前番茄周期：</p>
      <div class="choice-stack">
        <button class="choice-option" id="optOverlearn">
          <strong>用剩余 ${remMins} 分钟复盘检查至铃响（推荐）</strong>
          <span>铃响后记为 1 个完整有效番茄，并推进长休轮次</span>
        </button>
        <button class="choice-option" id="optEarlyBreak">
          <strong>立刻提前结束并短休 ${store.settings.shortBreakMin} 分钟</strong>
          <span>如实记录 ${mins} 分钟有效专注时长 · 有效番茄数与长休计数 +0</span>
        </button>
        <button class="choice-option" id="optEarlyIdle">
          <strong>立刻提前结束并回到计划</strong>
          <span>如实记录 ${mins} 分钟有效专注时长 · 不进入休息</span>
        </button>
      </div>
    `);

    document.getElementById('optOverlearn').onclick = () => {
      t.done = true;
      engine.state = 'OVERLEARNING';
      closeModal();
      renderAll();
      showToast('进入复盘阶段，铃响后计完整 1 番茄');
    };
    document.getElementById('optEarlyBreak').onclick = () => {
      t.done = true;
      recordSession('focus', 'early_done', elapsed, 0, 'timer', t);
      ensurePinnedTask();
      closeModal();
      enterBreak('short');
      showToast(`已记录 ${mins} 分钟有效专注（提前结束）`);
    };
    document.getElementById('optEarlyIdle').onclick = () => {
      t.done = true;
      recordSession('focus', 'early_done', elapsed, 0, 'timer', t);
      engine.state = 'IDLE';
      engine.surface = 'standard';
      stopTickLoop();
      ensurePinnedTask();
      closeModal();
      renderAll();
      showToast(`已记录 ${mins} 分钟有效专注（提前结束）`);
    };
  }

  /* Crash Recovery Simulation (14:00 start -> 14:08 crash -> 14:12 restart) */
  function simulateCrashRecovery() {
    stopTickLoop();
    closeSlip();
    const t = ensurePinnedTask();
    engine.state = 'RECOVERY_PENDING';
    engine.surface = 'standard';
    engine.targetSec = store.settings.focusMin * 60;
    engine.confirmedSec = 480; // 8 minutes confirmed before crash
    engine.recoveryInfo = {
      taskId: t ? t.id : 0,
      confirmedSec: 480,
      crashAtHM: '14:08',
      vacuumMin: 4,
      reason: 'crash'
    };
    renderAll();
    showToast('已模拟进程异常中断恢复场景');
  }

  /* ---------- Modal & Interruption Slip ---------- */
  function openModal(html) {
    el.sheetCard.innerHTML = html;
    el.overlay.hidden = false;
  }
  function closeModal() {
    el.overlay.hidden = true;
  }
  el.overlay.addEventListener('click', (e) => {
    if (e.target === el.overlay) closeModal();
  });

  function toggleSlip() {
    engine.slipOpen = !engine.slipOpen;
    el.slip.hidden = !engine.slipOpen;
    syncSlipKindUI();
    renderAll();
    if (engine.slipOpen) {
      el.slipInput.value = '';
      setTimeout(() => el.slipInput.focus(), 20);
    }
  }
  function closeSlip() {
    engine.slipOpen = false;
    el.slip.hidden = true;
  }
  function syncSlipKindUI() {
    const ext = engine.slipKind === 'external';
    el.slipMark.textContent = ext ? '外部' : '杂念';
    el.slipMark.classList.toggle('external', ext);
    el.slipKindBtn.textContent = ext ? '切杂念' : '切外部';
  }
  el.slipMark.onclick = el.slipKindBtn.onclick = () => {
    engine.slipKind = engine.slipKind === 'internal' ? 'external' : 'internal';
    syncSlipKindUI();
    el.slipInput.focus();
  };
  el.slipForm.onsubmit = (e) => {
    e.preventDefault();
    const text = el.slipInput.value.trim();
    if (!text) return;
    // Never pauses timer! Pure interruption event + Later inbox item
    if (engine.state === 'FOCUSING' || engine.state === 'OVERLEARNING') {
      engine.interruptionCount += 1;
    }
    store.tasks.unshift({
      id: ++store.nextId,
      pool: 2,
      name: text,
      cat: getTask(engine.pinnedTaskId)?.cat ?? 0,
      kind: engine.slipKind,
      estPomo: 1,
      donePomo: 0,
      actualSec: 0,
      done: false,
      archived: false,
      subs: []
    });
    closeSlip();
    Sound.play('tick');
    renderAll();
    showToast(`已存入稍后处理（${engine.slipKind === 'external' ? '外部干扰' : '内部杂念'}）· 计时未中断`);
  };

  /* ---------- Stamp Renderer (Ink-Stamped Squares + Real Early Minutes) ---------- */
  function renderStamps(t) {
    const est = Math.max(0, t.estPomo || 0);
    const done = t.donePomo || 0;
    const shownSlots = Math.min(Math.max(est, done), 6);
    let html = '<span class="stamps">';
    for (let i = 0; i < shownSlots; i++) {
      html += `<i class="stamp ${i < done ? 'done' : ''}" title="${i < done ? '已完成番茄' : '预估番茄'}"></i>`;
    }
    if (est > 0 && done > est) {
      html += `<span class="stamp-extra" title="超出初始预估">+${done - est}</span>`;
    }
    // Show leftover real minutes from early_done honestly (never faked as full pomo)
    const fullSec = done * store.settings.focusMin * 60;
    const extraSec = Math.max(0, (t.actualSec || 0) - fullSec);
    if (extraSec >= 300) {
      html += `<span class="stamp-early" title="提前结束保留的真实专注时长">+${Math.round(extraSec / 60)}m</span>`;
    }
    html += '</span>';
    return html;
  }

  /* ---------- Fast DOM Update for 200ms Tick (Zero Flicker) ---------- */
  function updateLiveClockDOM() {
    const rem = Math.max(0, engine.targetSec - engine.confirmedSec);
    const pct = Math.min(100, Math.max(0, (engine.confirmedSec / Math.max(1, engine.targetSec)) * 100));

    el.filament.style.width = `${100 - pct}%`;

    const readout = el.inner.querySelector('[data-live-clock]');
    if (readout) readout.textContent = fmtClock(rem);

    const fill = el.inner.querySelector('[data-vernier-fill]');
    if (fill) fill.style.width = `${pct}%`;

    const needle = el.inner.querySelector('[data-vernier-needle]');
    if (needle) needle.style.left = `${pct}%`;

    const restFill = el.inner.querySelector('[data-rest-fill]');
    if (restFill) restFill.style.width = `${100 - pct}%`;

    const pauseNote = el.inner.querySelector('[data-live-pause]');
    if (pauseNote && engine.state === 'PAUSED') {
      pauseNote.textContent = `· ${fmtClock(engine.pausedSec)}`;
    }
  }

  /* ---------- Main Window Renderer (3 Unified Morphing Surfaces) ---------- */
  function renderMainWindow() {
    const isRest = engine.surface === 'rest';
    const isCapsule = engine.surface === 'capsule';
    el.win.dataset.surface = engine.surface;
    el.win.dataset.phase = engine.state;
    el.win.classList.toggle('from-short', engine.lastBreakKind === 'short');
    el.win.classList.toggle('from-long', engine.lastBreakKind === 'long');
    el.win.classList.toggle('dimmed', isCapsule && engine.state === 'FOCUSING');

    if (isCapsule) {
      renderCapsuleSurface();
    } else if (isRest) {
      renderRestSurface();
    } else {
      renderStandardSurface();
    }
    updateLiveClockDOM();
  }

  function renderStandardSurface() {
    const todayTasks = getTodayTasks();
    const activeTasks = todayTasks.filter((t) => !t.done);
    const doneTasks = todayTasks.filter((t) => t.done);
    const laterTasks = getLaterTasks();
    const pinned = ensurePinnedTask();

    const isRunning = engine.state === 'FOCUSING';
    const isPaused = engine.state === 'PAUSED';
    const isOver = engine.state === 'OVERLEARNING';
    const isBusy = isRunning || isPaused || isOver;
    const isRecovery = engine.state === 'RECOVERY_PENDING';

    // Soft Budget calculation
    const budget = store.settings.dailyBudget;
    const plannedTotal = todayTasks.reduce((acc, t) => acc + (t.estPomo || 0), 0);
    const todayFullPomos = store.sessions.filter((s) => s.statDay === TODAY && s.kind === 'focus' && s.status === 'completed').length;
    const totalPips = Math.max(budget, Math.min(plannedTotal, budget + 4));
    let pipsHtml = '';
    for (let i = 0; i < totalPips; i++) {
      let cls = 'budget-pip';
      if (i < todayFullPomos) cls += ' filled-done';
      else if (i >= budget && i < plannedTotal) cls += ' overflow';
      else if (i < plannedTotal) cls += ' filled-plan';
      pipsHtml += `<span class="${cls}"></span>`;
    }

    // Vernier ruler ticks (26 hairlines for 25 intervals)
    let ticksHtml = '';
    for (let i = 0; i <= 25; i++) {
      ticksHtml += `<i class="v-tick ${i % 5 === 0 ? 'major' : ''}"></i>`;
    }

    // 4-Cycle Pips
    let cycleHtml = '<span class="cycle-pips" title="本轮长休进度">';
    for (let i = 0; i < store.settings.cyclesPerLong; i++) {
      const cls = i < engine.cycleIndex ? 'done' : (i === engine.cycleIndex && isBusy ? 'current' : '');
      cycleHtml += `<i class="cycle-pip ${cls}"></i>`;
    }
    cycleHtml += '</span>';

    const d = new Date();
    const dateSub = `${d.getMonth() + 1}月${d.getDate()}日 周${'日一二三四五六'[d.getDay()]}`;

    let stageHtml = '';
    if (isRecovery && engine.recoveryInfo) {
      const r = engine.recoveryInfo;
      const rt = getTask(r.taskId);
      const mins = Math.round(r.confirmedSec / 60);
      const remMins = Math.max(1, Math.round((engine.targetSec - r.confirmedSec) / 60));
      stageHtml = `
        <section class="recovery-card">
          <div class="recovery-title">
            <svg viewBox="0 0 20 20"><path d="M10 3v7l4 2"/><circle cx="10" cy="10" r="7.5"/></svg>
            上次专注意外中断 · 诚实恢复
          </div>
          <div class="recovery-desc">
            任务《<strong>${esc(rt ? rt.name : '自由专注')}</strong>》于 <strong>${r.crashAtHM}</strong> 中断，中断前已确认专注 <strong>${mins} 分钟</strong>。空档的 ${r.vacuumMin} 分钟<strong>未计入专注</strong>。
          </div>
          <div class="recovery-actions">
            <button class="pill-btn primary" data-act="rec-resume">继续剩余 ${remMins} 分钟</button>
            ${r.confirmedSec >= 300 ? `<button class="pill-btn subtle" data-act="rec-early">仅存 ${mins}m 提前结束</button>` : ''}
            <button class="pill-btn ghost" data-act="rec-abort">作废</button>
          </div>
        </section>
      `;
    } else {
      const kickerLabel = isRunning ? '专注中'
        : isPaused ? '已暂停'
        : isOver ? '复盘收尾'
        : (store.settings.strictMode ? '就绪 · 严格模式' : '就绪 · 温和模式');
      const ledCls = isRunning ? 'focusing' : isPaused ? 'paused' : isOver ? 'overlearning' : '';
      const displayRem = isBusy ? Math.max(0, engine.targetSec - engine.confirmedSec) : store.settings.focusMin * 60;

      stageHtml = `
        <section class="focus-stage ${isRunning ? 'is-running' : ''} ${isPaused ? 'is-paused' : ''} ${isOver ? 'is-overlearning' : ''}">
          <div class="stage-top-row">
            <div class="stage-kicker">
              <span class="status-led ${ledCls}"></span>
              <span>${kickerLabel}</span>
              ${isPaused ? `<span data-live-pause style="font-family:var(--font-mono);color:var(--accent-amber)">· ${fmtClock(engine.pausedSec)}</span>` : ''}
            </div>
            ${cycleHtml}
          </div>

          <div class="stage-main-row">
            <div class="stage-task-info">
              <div class="stage-task-name" data-act="open-detail" data-id="${pinned ? pinned.id : 0}">
                ${pinned ? esc(pinned.name) : '暂无待办，可直接开启自由专注'}
              </div>
              <div class="stage-task-sub">
                ${pinned ? `
                  <span style="color:var(--cat-${pinned.cat % 5});font-weight:500">${esc(store.categories[pinned.cat])}</span>
                  ${renderStamps(pinned)}
                ` : '<span>随时在下方添加今日任务</span>'}
              </div>
            </div>
            <div class="chrono-readout" data-live-clock data-act="${!isBusy ? 'cycle-focus-min' : ''}" title="${!isBusy ? '点击快捷切换时长 (15/25/35/45m)' : ''}">${fmtClock(displayRem)}</div>
          </div>

          <div class="vernier-wrap">
            <div class="vernier-track" title="${isBusy ? '当前番茄游标进度' : '滚动微调默认专注时长'}" id="vernierTrack">
              <div class="vernier-fill" data-vernier-fill style="width:0%"></div>
              <div class="vernier-ticks">${ticksHtml}</div>
              <div class="vernier-needle" data-vernier-needle style="left:0%"></div>
            </div>
            <div class="vernier-scale-nums">
              <span>00</span><span>05</span><span>10</span><span>15</span><span>20</span><span>${pad2(store.settings.focusMin)}</span>
            </div>
          </div>

          <div class="stage-controls">
            <div class="stage-controls-left">
              ${!isBusy ? `
                <button class="pill-btn primary" data-act="start-focus">
                  <svg viewBox="0 0 20 20" style="width:13px;height:13px;fill:currentColor;stroke:none"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
                  开始专注
                </button>
              ` : isRunning ? `
                ${!store.settings.strictMode ? `<button class="pill-btn subtle" data-act="pause-focus">暂停</button>` : ''}
                ${pinned ? `<button class="pill-btn primary" data-act="complete-active">完成任务</button>` : ''}
                <button class="pill-btn ghost" data-act="abort-focus">放弃</button>
              ` : isPaused ? `
                <button class="pill-btn primary" data-act="resume-focus">继续专注</button>
                <button class="pill-btn ghost" data-act="abort-focus">放弃</button>
              ` : `
                <button class="pill-btn subtle" data-act="abort-focus">结束复盘</button>
              `}
            </div>
            <div class="stage-controls-right">
              ${isBusy ? `
                <button class="icon-btn ${engine.slipOpen ? 'is-active' : ''}" data-act="toggle-slip" title="记下打断（不暂停计时）">
                  <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
                </button>
                <button class="icon-btn" data-act="to-capsule" title="收束为迷你专注胶囊">
                  <svg viewBox="0 0 20 20"><path d="M13 4h3v3M7 16H4v-3M16 4l-4.5 4.5M4 16l4.5-4.5"/></svg>
                </button>
              ` : `
                <button class="icon-btn" data-act="to-capsule" title="切换迷你胶囊">
                  <svg viewBox="0 0 20 20"><path d="M4 10h12M7 6h6M7 14h6"/></svg>
                </button>
              `}
            </div>
          </div>

          ${isBusy && pinned && pinned.subs.length ? `
            <div class="stage-substeps">
              ${pinned.subs.map((s, idx) => `
                <div class="substep-row ${s.done ? 'done' : ''}" data-act="toggle-sub" data-id="${pinned.id}" data-sub="${idx}">
                  <span class="substep-box">${s.done ? '✓' : ''}</span>
                  <span>${esc(s.text)}</span>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </section>
      `;
    }

    const queueTasks = activeTasks.filter((t) => !pinned || t.id !== pinned.id);

    el.inner.innerHTML = `
      <header class="std-header" data-drag-handle>
        <div class="std-date-block">
          <h1 class="std-day-title">今日</h1>
          <span class="std-date-sub">${dateSub}</span>
        </div>
        <div class="std-header-actions">
          <button class="icon-btn ${store.settings.pinned ? 'is-active' : ''}" data-act="toggle-pin" title="${store.settings.pinned ? '已始终置顶' : '已贴回桌面'}">
            <svg viewBox="0 0 20 20"><path d="M12.5 3.5l4 4-2.5 1-3.5 3.5v3L5 9.5h3l3.5-3.5zM7.5 12.5L3.5 16.5"/></svg>
          </button>
          <button class="icon-btn" data-act="open-folio" data-tab="settings" title="设置与自定义">
            <svg viewBox="0 0 20 20"><path d="M4 6h4m4 0h4M4 14h8m4 0h0"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="14" r="2"/></svg>
          </button>
        </div>
      </header>

      <div class="budget-strip" title="今日软预算参考：完成 ${todayFullPomos} / 已排 ${plannedTotal} / 参考预算 ${budget}">
        <div class="budget-pips">${pipsHtml}</div>
        <span class="budget-text ${plannedTotal > budget ? 'is-over' : ''}">已排 ${plannedTotal}/${budget} ${POMO_SVG}</span>
      </div>

      ${stageHtml}

      <section class="queue-section">
        ${queueTasks.length ? `
          <div class="queue-label">
            <span>今日队列 · ${queueTasks.length}</span>
            <button style="font-size:11px;color:var(--ink-muted)" data-act="open-folio" data-tab="inventory">+ 从活动清单挑选</button>
          </div>
          ${queueTasks.map((t) => `
            <div class="task-row" style="--row-cat:var(--cat-${t.cat % 5})">
              <button class="check-circle" data-act="toggle-task" data-id="${t.id}" title="标记完成"></button>
              <div class="task-body" data-act="pin-task" data-id="${t.id}" title="点击推上专注舞台">
                <div class="task-title">${esc(t.name)}</div>
                <div class="task-meta">
                  <span>${esc(store.categories[t.cat])}</span>
                  ${renderStamps(t)}
                </div>
              </div>
              <button class="task-quick-play" data-act="play-task" data-id="${t.id}" title="立即开始专注此任务">
                <svg viewBox="0 0 20 20" style="width:12px;height:12px;fill:currentColor;stroke:none"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
              </button>
            </div>
          `).join('')}
        ` : (activeTasks.length === 0 ? `
          <div style="text-align:center;padding:18px 0 12px;color:var(--ink-muted);font-size:12.5px">
            今日待办已全部清空 · 可从「活动清单」挑选下一项
          </div>
        ` : '')}
      </section>

      <div class="fold-bar">
        ${laterTasks.length ? `
          <button class="fold-toggle" data-act="toggle-later">
            <span>${engine.showLater ? '▾' : '▸'} 稍后处理</span>
            <span class="fold-count">${laterTasks.length}</span>
          </button>
        ` : ''}
        ${doneTasks.length ? `
          <button class="fold-toggle" data-act="toggle-done">
            <span>${engine.showDone ? '▾' : '▸'} 已完成</span>
            <span class="fold-count">${doneTasks.length}</span>
          </button>
        ` : ''}
      </div>

      ${engine.showLater && laterTasks.length ? `
        <div class="fold-list">
          ${laterTasks.map((l) => `
            <div class="later-row">
              <span class="later-kind">${l.kind === 'external' ? '外部' : '杂念'}</span>
              <span class="later-text">${esc(l.name)}</span>
              <span class="later-actions">
                <button class="later-act-btn" data-act="later-today" data-id="${l.id}" title="转入今日待办">今日</button>
                <button class="later-act-btn" data-act="later-inv" data-id="${l.id}" title="移入活动清单">清单</button>
                <button class="later-act-btn" data-act="later-done" data-id="${l.id}" title="处理完成并划掉">✓</button>
              </span>
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${engine.showDone && doneTasks.length ? `
        <div class="fold-list">
          ${doneTasks.map((t) => `
            <div class="task-row is-done" style="--row-cat:var(--cat-${t.cat % 5})">
              <button class="check-circle" data-act="toggle-task" data-id="${t.id}" title="恢复为未完成">✓</button>
              <div class="task-body">
                <div class="task-title">${esc(t.name)}</div>
                <div class="task-meta">${renderStamps(t)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      ` : ''}

      <div class="composer-wrap">
        <form class="composer" id="quickAddForm">
          <input type="text" id="quickAddInput" placeholder="添加今日学习任务…" maxlength="100" autocomplete="off" />
          <button type="button" class="est-stepper" data-act="cycle-est" title="点击循环预估番茄数 (1-6)">${engine.composeEst} ${POMO_SVG}</button>
          <button type="submit" class="icon-btn" style="width:26px;height:26px" title="添加 (Enter)">
            <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
          </button>
        </form>
      </div>

      <nav class="bottom-dock" aria-label="展开附着卷宗面板">
        <button class="dock-btn ${engine.folioTab === 'inventory' ? 'is-active' : ''}" data-act="open-folio" data-tab="inventory">
          <svg viewBox="0 0 20 20"><path d="M4 5.5h12M4 10h12M4 14.5h8"/></svg>
          活动清单
        </button>
        <button class="dock-btn ${engine.folioTab === 'records' ? 'is-active' : ''}" data-act="open-folio" data-tab="records">
          <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.8 1.8"/></svg>
          学习记录
        </button>
        <button class="dock-btn ${engine.folioTab === 'insights' ? 'is-active' : ''}" data-act="open-folio" data-tab="insights">
          <svg viewBox="0 0 20 20"><path d="M4.5 15V9.5M10 15V5M15.5 15v-3.5"/></svg>
          统计与小结
        </button>
      </nav>
    `;

    // Bind Vernier wheel adjustment when IDLE
    const vt = document.getElementById('vernierTrack');
    if (vt && !isBusy) {
      vt.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 5 : -5;
        store.settings.focusMin = Math.min(60, Math.max(10, store.settings.focusMin + delta));
        renderAll();
      }, { passive: false });
    }
    const qForm = document.getElementById('quickAddForm');
    if (qForm) {
      qForm.onsubmit = (e) => {
        e.preventDefault();
        const inp = document.getElementById('quickAddInput');
        const name = inp.value.trim();
        if (!name) return;
        const nt = {
          id: ++store.nextId,
          pool: 0,
          name,
          cat: 0,
          estPomo: engine.composeEst,
          donePomo: 0,
          actualSec: 0,
          done: false,
          archived: false,
          deadline: '',
          subs: []
        };
        store.tasks.unshift(nt);
        if (!engine.pinnedTaskId) engine.pinnedTaskId = nt.id;
        inp.value = '';
        Sound.play('tick');
        renderAll();
      };
    }
  }

  function renderCapsuleSurface() {
    const t = getTask(engine.pinnedTaskId);
    const isPaused = engine.state === 'PAUSED';
    const isOver = engine.state === 'OVERLEARNING';
    const isIdle = engine.state === 'IDLE';
    const rem = isIdle ? store.settings.focusMin * 60 : Math.max(0, engine.targetSec - engine.confirmedSec);
    const ledCls = engine.state === 'FOCUSING' ? 'focusing' : (isPaused || isOver ? 'paused' : '');

    el.inner.innerHTML = `
      <div class="capsule-bar" data-drag-handle>
        <span class="status-led ${ledCls}"></span>
        <span class="capsule-time" data-live-clock>${fmtClock(rem)}</span>
        <span class="capsule-task">${isOver ? '复盘 · ' : ''}${t ? esc(t.name) : '自由专注'}</span>

        <div class="capsule-hover-tools">
          ${isIdle ? `
            <button class="icon-btn" data-act="start-focus" title="开始专注">
              <svg viewBox="0 0 20 20" style="fill:currentColor;stroke:none;width:13px;height:13px"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
            </button>
          ` : isPaused ? `
            <button class="icon-btn" data-act="resume-focus" title="继续专注">
              <svg viewBox="0 0 20 20" style="fill:currentColor;stroke:none;width:13px;height:13px"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
            </button>
          ` : (!store.settings.strictMode && engine.state === 'FOCUSING') ? `
            <button class="icon-btn" data-act="pause-focus" title="暂停">
              <svg viewBox="0 0 20 20"><path d="M7 5v10M13 5v10"/></svg>
            </button>
          ` : ''}
          ${(engine.state === 'FOCUSING' && t) ? `
            <button class="icon-btn" data-act="complete-active" title="完成当前任务">
              <svg viewBox="0 0 20 20"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>
            </button>
          ` : ''}
          <button class="icon-btn" data-act="to-standard" title="展开回标准便签">
            <svg viewBox="0 0 20 20"><path d="M7 4H4v3M13 16h3v-3M4 4l4.5 4.5M16 16l-4.5-4.5"/></svg>
          </button>
        </div>

        <button class="capsule-plus-btn ${engine.slipOpen ? 'is-open' : ''}" data-act="toggle-slip" title="1秒记下打断（不暂停计时）">
          <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
        </button>
      </div>
    `;
  }

  function renderRestSurface() {
    const isLong = engine.state === 'LONG_BREAK' || (engine.state === 'BREAK_DONE' && engine.lastBreakKind === 'long');
    const isDone = engine.state === 'BREAK_DONE';
    const rem = isDone ? 0 : Math.max(0, engine.targetSec - engine.confirmedSec);
    const laterTasks = getLaterTasks();

    el.inner.innerHTML = `
      <div class="rest-canvas ${isLong ? 'is-long' : ''}">
        <div class="rest-progress-line"><div class="rest-progress-fill" data-rest-fill style="width:100%"></div></div>
        <div class="rest-horizon" aria-hidden="true"></div>
        <div class="rest-arc" aria-hidden="true"></div>

        <header class="rest-header" data-drag-handle>
          <div class="rest-badge">
            <svg viewBox="0 0 20 20"><path d="M4 13c2.5-4 9.5-4 12 0"/><path d="M10 4v3M5.5 6.5l1.5 1.5M14.5 6.5L13 8"/></svg>
            <span>${isDone ? '休息已满' : isLong ? '长休息 · 深度恢复' : '短休息 · 放空片刻'}</span>
          </div>
          <button class="icon-btn" data-act="to-standard" title="返回便签视图">
            <svg viewBox="0 0 20 20"><path d="M4 6h12M4 10h12M4 14h8"/></svg>
          </button>
        </header>

        <div class="rest-center">
          <div class="rest-time" data-live-clock>${isDone ? '00:00' : fmtClock(rem)}</div>
          <div class="rest-mantra">
            ${isDone
              ? '随时开启下一个专注周期'
              : isLong
                ? '离开座位走动一下，让大脑自然沉淀刚才所学'
                : '移开视线远眺窗外，喝一口水，不必惦记待办'}
          </div>
          ${isLong && !isDone ? `
            <div class="rest-milestone"><span style="letter-spacing:3px">●●●●</span><span>已完成一组 ${store.settings.cyclesPerLong} 番茄专注</span></div>
          ` : ''}
        </div>

        <div class="rest-actions">
          ${isDone ? `
            <button class="pill-btn rest-primary" data-act="start-focus">开始下一番茄</button>
            <button class="pill-btn subtle" data-act="end-to-idle">回到今日计划</button>
          ` : `
            <button class="pill-btn subtle" data-act="extend-break" data-min="${isLong ? 5 : 2}">+${isLong ? 5 : 2} 分钟</button>
            <button class="pill-btn ghost" data-act="skip-break">跳过休息</button>
          `}
        </div>

        <div class="rest-footer">
          ${!engine.lastNoteSaved && engine.lastSessionId ? `
            <form class="rest-note-form" id="restNoteForm">
              <input type="text" id="restNoteInput" placeholder="选填：顺手记一句刚才的成果…" maxlength="80" autocomplete="off" />
              <button type="submit" style="font-size:11.5px;color:var(--ink-secondary);padding:2px 6px">保存</button>
            </form>
          ` : ''}
          ${laterTasks.length ? `
            <div>
              <button class="fold-toggle" data-act="toggle-rest-later" style="font-size:11.5px">
                <span>${engine.restShowLater ? '▾' : '▸'} 稍后处理</span>
                <span class="fold-count">${laterTasks.length}</span>
              </button>
              ${engine.restShowLater ? `
                <div style="margin-top:4px">
                  ${laterTasks.map((l) => `
                    <div class="later-row" style="padding:4px 6px">
                      <span class="later-kind">${l.kind === 'external' ? '外部' : '杂念'}</span>
                      <span class="later-text">${esc(l.name)}</span>
                      <button class="later-act-btn" data-act="later-done" data-id="${l.id}">✓</button>
                    </div>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>
      </div>
    `;

    const rnf = document.getElementById('restNoteForm');
    if (rnf) {
      rnf.onsubmit = (e) => {
        e.preventDefault();
        const val = document.getElementById('restNoteInput').value.trim();
        if (!val) return;
        const sess = store.sessions.find((s) => s.id === engine.lastSessionId);
        if (sess) sess.note = val;
        engine.lastNoteSaved = true;
        renderAll();
        showToast('已记录到刚才的学习流水');
      };
    }
  }

  /* ---------- Docked Slide-Out Folio Renderer ---------- */
  function renderFolio() {
    if (!engine.folioTab) {
      el.folio.hidden = true;
      return;
    }
    el.folio.hidden = false;
    const tabs = [
      ['inventory', '活动清单'],
      ['records', '学习记录'],
      ['insights', '统计与小结'],
      ['settings', '设置']
    ];
    el.folioTabs.innerHTML = tabs.map(([id, label]) => `
      <button class="folio-tab ${engine.folioTab === id ? 'is-active' : ''}" data-act="open-folio" data-tab="${id}">${label}</button>
    `).join('');

    if (engine.folioTab === 'inventory') renderInventoryTab();
    else if (engine.folioTab === 'records') renderRecordsTab();
    else if (engine.folioTab === 'insights') renderInsightsTab();
    else if (engine.folioTab === 'settings') renderSettingsTab();
  }

  function renderInventoryTab() {
    const items = getInventoryTasks().filter((t) => engine.invFilter < 0 || t.cat === engine.invFilter);
    el.folioBody.innerHTML = `
      <div class="chip-row">
        <button class="filter-chip ${engine.invFilter === -1 ? 'is-active' : ''}" data-act="inv-filter" data-cat="-1">全部方向</button>
        ${store.categories.map((c, i) => `
          <button class="filter-chip ${engine.invFilter === i ? 'is-active' : ''}" data-act="inv-filter" data-cat="${i}">${esc(c)}</button>
        `).join('')}
      </div>

      <form class="inv-composer" id="invAddForm">
        <div class="inv-composer-row">
          <input type="text" id="invAddInput" placeholder="收入新的长期学习任务…" maxlength="100" autocomplete="off" />
          <button type="submit" class="pill-btn primary" style="height:28px;padding:0 11px;font-size:12px">添加</button>
        </div>
        <div class="inv-composer-row" style="justify-content:space-between">
          <select class="inv-select" id="invAddCat">
            ${store.categories.map((c, i) => `<option value="${i}" ${i === engine.invComposeCat ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
          <button type="button" class="est-stepper" data-act="cycle-inv-est">预估 ${engine.invComposeEst} ${POMO_SVG}</button>
        </div>
        ${engine.invComposeEst >= 6 ? `
          <div class="split-hint">任务预估超过 5 个番茄，建议拆分为 2~3 个可在单日推进的小任务（不强制）</div>
        ` : ''}
      </form>

      ${items.length ? items.map((t) => `
        <div class="inv-item" style="--row-cat:var(--cat-${t.cat % 5})">
          <div class="task-body">
            <div class="task-title">${esc(t.name)}</div>
            <div class="task-meta">
              <span>${esc(store.categories[t.cat])}</span>
              ${renderStamps(t)}
              ${t.deadline ? `<span>截止 ${esc(t.deadline)}</span>` : ''}
              ${t.estPomo >= 6 ? `<span style="color:var(--accent-amber)">建议拆分</span>` : ''}
            </div>
          </div>
          <button class="inv-pick-btn" data-act="pick-to-today" data-id="${t.id}">挑入今日 →</button>
        </div>
      `).join('') : `<div style="text-align:center;padding:28px 0;color:var(--ink-muted);font-size:12.5px">当前分类暂无长期任务</div>`}
    `;

    const catSel = document.getElementById('invAddCat');
    catSel.onchange = () => { engine.invComposeCat = Number(catSel.value); };
    document.getElementById('invAddForm').onsubmit = (e) => {
      e.preventDefault();
      const inp = document.getElementById('invAddInput');
      const name = inp.value.trim();
      if (!name) return;
      store.tasks.unshift({
        id: ++store.nextId,
        pool: 1,
        name,
        cat: engine.invComposeCat,
        estPomo: engine.invComposeEst,
        donePomo: 0,
        actualSec: 0,
        done: false,
        archived: false,
        deadline: '',
        subs: []
      });
      inp.value = '';
      Sound.play('tick');
      renderAll();
      showToast('已加入活动清单');
    };
  }

  function renderRecordsTab() {
    const focusSessions = store.sessions.filter((s) => {
      if (engine.recFilter === 'completed') return s.kind === 'focus' && s.status === 'completed';
      if (engine.recFilter === 'early') return s.status === 'early_done';
      if (engine.recFilter === 'manual') return s.source === 'manual';
      return s.kind === 'focus';
    });

    // Group by statDay
    const groups = new Map();
    for (const s of focusSessions) {
      if (!groups.has(s.statDay)) groups.set(s.statDay, []);
      groups.get(s.statDay).push(s);
    }

    const badgeText = {
      completed: '完整番茄',
      early_done: '提前结束',
      aborted: '已作废',
      skipped: '跳过休息'
    };

    let listHtml = '';
    for (const [day, list] of groups.entries()) {
      const validSec = list.filter((s) => s.status === 'completed' || s.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);
      const validPomos = list.reduce((a, b) => a + (b.pomoCredit || 0), 0);
      listHtml += `
        <div class="day-group-head">
          <strong>${formatDayLabel(day)}</strong>
          <span>${validPomos} ${POMO_SVG} · 有效专注 ${fmtDuration(validSec)}</span>
        </div>
        ${list.map((s) => `
          <div class="record-row">
            <div class="record-top">
              <span class="record-time">${s.startHM}–${s.endHM} · ${esc(s.categoryNameSnapshot)}</span>
              <span class="record-badge ${s.source === 'manual' ? 'manual' : s.status}">
                ${s.source === 'manual' ? '手动补录' : badgeText[s.status] || s.status} · ${Math.max(1, Math.round(s.actualSec / 60))}m
              </span>
            </div>
            <div class="record-title">${esc(s.taskTitleSnapshot)}</div>
            <div class="record-sub">
              <span>番茄计入 ${s.pomoCredit ? `+${s.pomoCredit}` : '+0'}</span>
              ${s.pauseCount ? `<span>暂停 ${s.pauseCount} 次 (${Math.round(s.pausedSec / 60)}m)</span>` : ''}
              ${s.interruptionCount ? `<span>打断记录 ${s.interruptionCount} 次</span>` : ''}
            </div>
            ${s.note ? `<div class="record-note">“${esc(s.note)}”</div>` : ''}
          </div>
        `).join('')}
      `;
    }

    el.folioBody.innerHTML = `
      <div class="section-bar">
        <div class="chip-row" style="margin:0">
          ${[['all', '全部专注'], ['completed', '完整'], ['early', '提前结束'], ['manual', '补录']].map(([k, lbl]) => `
            <button class="filter-chip ${engine.recFilter === k ? 'is-active' : ''}" data-act="rec-filter" data-val="${k}">${lbl}</button>
          `).join('')}
        </div>
        <button class="pill-btn subtle" style="height:28px;padding:0 10px;font-size:11.5px" data-act="open-manual-log">+ 补录专注</button>
      </div>
      ${listHtml || '<div style="text-align:center;padding:30px 0;color:var(--ink-muted)">暂无匹配记录</div>'}
    `;
  }

  function renderInsightsTab() {
    const todayFocus = store.sessions.filter((s) => s.statDay === TODAY && s.kind === 'focus');
    const todayValidSec = todayFocus.filter((s) => s.status === 'completed' || s.status === 'early_done').reduce((a, b) => a + b.actualSec, 0);
    const todayPomos = todayFocus.reduce((a, b) => a + (b.pomoCredit || 0), 0);
    const todayTasks = getTodayTasks();
    const todayDone = todayTasks.filter((t) => t.done).length;
    const totalInterrupts = todayFocus.reduce((a, b) => a + b.interruptionCount, 0);

    // 7-day mock trend + live today value
    const weekData = [
      { day: '二', pomos: 5 },
      { day: '三', pomos: 7 },
      { day: '四', pomos: 4 },
      { day: '五', pomos: 6 },
      { day: '六', pomos: 0 },
      { day: '日', pomos: 5 },
      { day: '今', pomos: todayPomos, isToday: true }
    ];
    const maxP = Math.max(8, ...weekData.map((w) => w.pomos));

    // Category time distribution (live from sessions)
    const catTotals = new Map();
    let grandSec = 0;
    for (const s of store.sessions) {
      if (s.kind === 'focus' && (s.status === 'completed' || s.status === 'early_done')) {
        catTotals.set(s.categoryNameSnapshot, (catTotals.get(s.categoryNameSnapshot) || 0) + s.actualSec);
        grandSec += s.actualSec;
      }
    }
    const catEntries = [...catTotals.entries()].sort((a, b) => b[1] - a[1]);

    // 24h quiet heatmap (12 two-hour blocks)
    const heatLevels = [0, 0, 0, 0.15, 0.85, 0.65, 0.4, 0.55, 0.25, 0.7, 0.95, 0.3];
    const unfinishedToday = todayTasks.filter((t) => !t.done);

    el.folioBody.innerHTML = `
      <div class="metric-grid">
        <div class="metric-card">
          <div class="metric-label">今日有效专注</div>
          <div class="metric-val">${fmtDuration(todayValidSec)}</div>
          <div class="metric-sub">${todayPomos} 个完整番茄 · 含提前结束</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">弹性周节律</div>
          <div class="metric-val">5 / 5 天</div>
          <div class="metric-sub">本周目标已达 · 周末休息不断势能</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">今日任务推进</div>
          <div class="metric-val">${todayDone} / ${todayTasks.length}</div>
          <div class="metric-sub">参考预算 ${store.settings.dailyBudget} 番茄</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">今日守住打断</div>
          <div class="metric-val">${totalInterrupts} 次</div>
          <div class="metric-sub">均已转存稍后处理，未打断心流</div>
        </div>
      </div>

      <div class="chart-card">
        <div class="chart-title">近 7 日完整番茄趋势 <span>单位：个</span></div>
        <div class="week-bars">
          ${weekData.map((w) => `
            <div class="bar-col">
              <span class="bar-val">${w.pomos || ''}</span>
              <div class="bar-pill ${w.isToday ? 'is-today' : ''} ${w.pomos ? 'has-data' : ''}" style="height:${Math.max(4, Math.round((w.pomos / maxP) * 58))}px"></div>
              <span class="bar-day">${w.day}</span>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="chart-card">
        <div class="chart-title">学习方向时间占比 <span>按历史分类快照聚合</span></div>
        <div class="spectrum-bar">
          ${catEntries.map(([name, sec]) => {
            const idx = Math.max(0, store.categories.indexOf(name));
            return `<div class="spectrum-seg" style="width:${(sec / Math.max(1, grandSec)) * 100}%;background:var(--cat-${idx % 5})"></div>`;
          }).join('')}
        </div>
        <div class="spectrum-legend">
          ${catEntries.map(([name, sec]) => {
            const idx = Math.max(0, store.categories.indexOf(name));
            return `<span class="legend-item"><i class="legend-dot" style="background:var(--cat-${idx % 5})"></i>${esc(name)} ${fmtDuration(sec)}</span>`;
          }).join('')}
        </div>
      </div>

      <div class="chart-card">
        <div class="chart-title">每日专注时段分布 <span>黄金窗口：09:00–11:00 · 20:00–22:00</span></div>
        <div class="heat-strip">
          ${heatLevels.map((v, i) => `
            <div class="heat-cell" title="${pad2(i * 2)}:00–${pad2(i * 2 + 2)}:00" style="${v ? `background:var(--accent-focus);opacity:${0.14 + v * 0.78}` : ''}"></div>
          `).join('')}
        </div>
        <div class="heat-axis"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
      </div>

      <div class="rhythm-note">
        <strong>节奏观察</strong>：近期「RAG项目」类任务平均实际耗时略高于初始预估约 1.2 个番茄，下次排期时可考虑拆分为两项或留足余量。
      </div>

      <div class="chart-card">
        <div class="chart-title">10 秒今日小结 <span>选填 · 零负担收尾</span></div>
        ${unfinishedToday.length ? unfinishedToday.map((t) => `
          <div class="digest-row">
            <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.name)}</span>
            <span style="display:flex;gap:4px;flex:none">
              <button class="later-act-btn" data-act="digest-inv" data-id="${t.id}">退回清单</button>
              <button class="later-act-btn" data-act="digest-done" data-id="${t.id}">划掉</button>
            </span>
          </div>
        `).join('') : '<div style="font-size:12px;color:var(--ink-muted);padding:4px 0 8px">今日任务已全部清空</div>'}
        <form id="dailySummaryForm" style="display:flex;gap:6px;margin-top:10px">
          <input class="field-input" id="dailySummaryInput" style="flex:1;font-size:12px;padding:6px 9px" placeholder="一句话留痕：今天最大的收获是什么？（可跳过）" value="${esc(store.dailySummary)}" />
          <button type="submit" class="pill-btn subtle" style="height:30px;padding:0 10px;font-size:12px">保存</button>
        </form>
      </div>
    `;

    document.getElementById('dailySummaryForm').onsubmit = (e) => {
      e.preventDefault();
      store.dailySummary = document.getElementById('dailySummaryInput').value.trim();
      showToast('今日小结已保存');
    };
  }

  function renderSettingsTab() {
    const s = store.settings;
    el.folioBody.innerHTML = `
      <div class="setting-group">
        <div class="setting-group-title">番茄周期与软预算</div>
        <div class="setting-list">
          ${[
            ['focusMin', '专注时长', '默认 25 分钟', '分', 5, 10, 60],
            ['shortBreakMin', '短休息时长', '默认 5 分钟', '分', 1, 1, 15],
            ['longBreakMin', '长休息时长', '默认 20 分钟', '分', 5, 10, 45],
            ['cyclesPerLong', '长休息触发周期', '默认 4 个完整番茄', '轮', 1, 2, 8],
            ['dailyBudget', '每日参考软预算', '仅作视觉参考，不硬性拦截', '个', 1, 2, 16]
          ].map(([key, name, hint, unit, step, min, max]) => `
            <div class="setting-row">
              <div><div class="setting-name">${name}</div><div class="setting-hint">${hint}</div></div>
              <div class="num-stepper">
                <button data-act="set-num" data-key="${key}" data-delta="${-step}" data-min="${min}" data-max="${max}">−</button>
                <span>${s[key]}${unit}</span>
                <button data-act="set-num" data-key="${key}" data-delta="${step}" data-min="${min}" data-max="${max}">+</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="setting-group">
        <div class="setting-group-title">专注规则与流转</div>
        <div class="setting-list">
          <div class="setting-row">
            <div><div class="setting-name">专注模式</div><div class="setting-hint">严格模式下禁止中途暂停</div></div>
            <div class="seg-ctrl">
              <button class="${!s.strictMode ? 'is-active' : ''}" data-act="set-strict" data-val="0">温和</button>
              <button class="${s.strictMode ? 'is-active' : ''}" data-act="set-strict" data-val="1">严格</button>
            </div>
          </div>
          <div class="setting-row">
            <div><div class="setting-name">专注结束自动进入休息</div><div class="setting-hint">默认开启，保护专注与休息交替</div></div>
            <button class="switch ${s.autoEnterBreak ? 'is-on' : ''}" data-act="toggle-set" data-key="autoEnterBreak"></button>
          </div>
          <div class="setting-row">
            <div><div class="setting-name">休息结束自动开下一轮</div><div class="setting-hint">默认关闭；开启后若离座将照常计时</div></div>
            <button class="switch ${s.autoStartFocus ? 'is-on' : ''}" data-act="toggle-set" data-key="autoStartFocus"></button>
          </div>
          <div class="setting-row">
            <div><div class="setting-name">专注时自动收束为迷你胶囊</div><div class="setting-hint">减少桌面遮挡，随时可展开</div></div>
            <button class="switch ${s.autoCapsule ? 'is-on' : ''}" data-act="toggle-set" data-key="autoCapsule"></button>
          </div>
        </div>
      </div>

      <div class="setting-group">
        <div class="setting-group-title">声画与外观</div>
        <div class="setting-list">
          <div class="setting-row">
            <div><div class="setting-name">界面主题</div><div class="setting-hint">晨纸（日间） / 夜墨（夜间学习）</div></div>
            <div class="seg-ctrl">
              <button class="${s.theme === 'day' ? 'is-active' : ''}" data-act="set-theme" data-val="day">晨纸</button>
              <button class="${s.theme === 'night' ? 'is-active' : ''}" data-act="set-theme" data-val="night">夜墨</button>
            </div>
          </div>
          <div class="setting-row">
            <div><div class="setting-name">原生合成提示音</div><div class="setting-hint">铜铃结束音与轻触反馈</div></div>
            <button class="switch ${s.sound ? 'is-on' : ''}" data-act="toggle-set" data-key="sound"></button>
          </div>
        </div>
      </div>
    `;
  }

  function openTaskDetailModal(t) {
    openModal(`
      <h3>编辑学习任务</h3>
      <form id="taskDetailForm">
        <div class="field-stack">
          <label class="field-label">任务名称
            <input class="field-input" id="tdName" value="${esc(t.name)}" maxlength="100" />
          </label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <label class="field-label">学习方向
              <select class="field-input" id="tdCat">
                ${store.categories.map((c, i) => `<option value="${i}" ${i === t.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
            </label>
            <label class="field-label">预估番茄数
              <input class="field-input" type="number" id="tdEst" value="${t.estPomo}" min="0" max="12" />
            </label>
          </div>
          <label class="field-label">执行子步骤（每行一项）
            <textarea class="field-input" id="tdSubs" rows="3" placeholder="拆出能在 25 分钟内推进的小步骤…">${esc(t.subs.map((s) => s.text).join('\n'))}</textarea>
          </label>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span style="font-size:11.5px;color:var(--ink-muted)">已完成 ${t.donePomo} 完整番茄 · 累计 ${fmtDuration(t.actualSec)}</span>
          <div style="display:flex;gap:8px">
            <button type="button" class="pill-btn ghost" id="tdCancel">取消</button>
            <button type="submit" class="pill-btn primary">保存</button>
          </div>
        </div>
      </form>
    `);
    document.getElementById('tdCancel').onclick = closeModal;
    document.getElementById('taskDetailForm').onsubmit = (e) => {
      e.preventDefault();
      const name = document.getElementById('tdName').value.trim();
      if (name) t.name = name;
      t.cat = Number(document.getElementById('tdCat').value);
      t.estPomo = Math.max(0, Math.min(12, Number(document.getElementById('tdEst').value) || 0));
      const lines = document.getElementById('tdSubs').value.split('\n').map((x) => x.trim()).filter(Boolean);
      const oldMap = new Map(t.subs.map((s) => [s.text, s.done]));
      t.subs = lines.map((text) => ({ text, done: !!oldMap.get(text) }));
      closeModal();
      renderAll();
      showToast('任务详情已更新');
    };
  }

  function openManualLogModal() {
    const allOpen = store.tasks.filter((t) => t.pool !== 2 && !t.archived);
    openModal(`
      <h3>手动补录专注</h3>
      <p>忘记开启计时器时使用。系统将标记为手动补录，不影响当前四轮长休计数。</p>
      <form id="manualLogForm">
        <div class="field-stack">
          <label class="field-label">归属任务
            <select class="field-input" id="mlTask">
              <option value="0">自由专注（不绑定任务）</option>
              ${allOpen.map((t) => `<option value="${t.id}" ${t.id === engine.pinnedTaskId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
            </select>
          </label>
          <label class="field-label">实际专注时长（分钟）
            <input class="field-input" type="number" id="mlMin" value="25" min="5" max="180" />
          </label>
          <label class="field-label">备注（选填）
            <input class="field-input" type="text" id="mlNote" placeholder="例如：沉浸写完检索模块，忘开计时器" maxlength="80" />
          </label>
          <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--ink-secondary);cursor:pointer">
            <input type="checkbox" id="mlCredit" /> 同时按 ${store.settings.focusMin} 分钟折算为任务有效番茄数
          </label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="pill-btn ghost" id="mlCancel">取消</button>
          <button type="submit" class="pill-btn primary">保存补录</button>
        </div>
      </form>
    `);
    document.getElementById('mlCancel').onclick = closeModal;
    document.getElementById('manualLogForm').onsubmit = (e) => {
      e.preventDefault();
      const tid = Number(document.getElementById('mlTask').value);
      const mins = Math.max(5, Math.min(180, Number(document.getElementById('mlMin').value) || 25));
      const note = document.getElementById('mlNote').value.trim();
      const creditOn = document.getElementById('mlCredit').checked;
      const credit = creditOn ? Math.floor(mins / store.settings.focusMin) : 0;
      const t = getTask(tid);
      recordSession('focus', 'completed', mins * 60, credit, 'manual', t, note);
      closeModal();
      renderAll();
      showToast(`已补录 ${mins} 分钟专注记录`);
    };
  }

  function renderAll() {
    document.body.dataset.theme = store.settings.theme;
    renderMainWindow();
    renderFolio();
  }

  /* ---------- Delegated Click Router ---------- */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = Number(btn.dataset.id || 0);

    switch (act) {
      case 'start-focus':
        startFocus();
        break;
      case 'play-task':
        if (engine.state === 'FOCUSING' || engine.state === 'PAUSED') {
          showToast('当前正在专注中，请先结束或放弃当前周期');
        } else {
          startFocus(id);
        }
        break;
      case 'open-detail': {
        const t = getTask(id);
        if (!t) break;
        openTaskDetailModal(t);
        break;
      }
      case 'cycle-focus-min': {
        if (engine.state !== 'IDLE') break;
        const presets = [15, 25, 35, 45];
        const idx = presets.indexOf(store.settings.focusMin);
        store.settings.focusMin = presets[(idx + 1) % presets.length];
        engine.targetSec = store.settings.focusMin * 60;
        Sound.play('tick');
        renderAll();
        showToast(`专注时长已调至 ${store.settings.focusMin} 分钟`);
        break;
      }
      case 'pin-task':
        if (engine.state === 'IDLE') {
          engine.pinnedTaskId = id;
          Sound.play('tick');
          renderAll();
        }
        break;
      case 'pause-focus':
        pauseFocus();
        break;
      case 'resume-focus':
        resumeFocus();
        break;
      case 'abort-focus':
        abortFocus();
        break;
      case 'complete-active':
        handleCompleteActiveTask();
        break;
      case 'to-capsule':
        engine.surface = 'capsule';
        renderAll();
        break;
      case 'to-standard':
        engine.surface = 'standard';
        renderAll();
        break;
      case 'toggle-slip':
        toggleSlip();
        break;
      case 'extend-break':
        extendBreak(Number(btn.dataset.min || 2));
        break;
      case 'skip-break':
        skipBreak(false);
        break;
      case 'end-to-idle':
        engine.state = 'IDLE';
        engine.surface = 'standard';
        renderAll();
        break;
      case 'toggle-task': {
        const t = getTask(id);
        if (!t) return;
        t.done = !t.done;
        Sound.play('tick');
        ensurePinnedTask();
        renderAll();
        break;
      }
      case 'toggle-sub': {
        const t = getTask(id);
        const sub = t?.subs[Number(btn.dataset.sub)];
        if (sub) {
          sub.done = !sub.done;
          Sound.play('tick');
          renderAll();
        }
        break;
      }
      case 'toggle-later':
        engine.showLater = !engine.showLater;
        renderAll();
        break;
      case 'toggle-done':
        engine.showDone = !engine.showDone;
        renderAll();
        break;
      case 'toggle-rest-later':
        engine.restShowLater = !engine.restShowLater;
        renderAll();
        break;
      case 'later-today': {
        const t = getTask(id);
        if (t) { t.pool = 0; renderAll(); showToast('已转入今日待办'); }
        break;
      }
      case 'later-inv': {
        const t = getTask(id);
        if (t) { t.pool = 1; renderAll(); showToast('已移入活动清单'); }
        break;
      }
      case 'later-done': {
        const t = getTask(id);
        if (t) { t.done = true; Sound.play('tick'); renderAll(); }
        break;
      }
      case 'cycle-est':
        engine.composeEst = (engine.composeEst % 6) + 1;
        renderAll();
        break;
      case 'cycle-inv-est':
        engine.invComposeEst = (engine.invComposeEst % 8) + 1;
        renderFolio();
        break;
      case 'toggle-pin':
        store.settings.pinned = !store.settings.pinned;
        renderAll();
        showToast(store.settings.pinned ? '已切换：始终置顶' : '已切换：贴回桌面');
        break;
      case 'open-folio': {
        const tab = btn.dataset.tab;
        engine.folioTab = (engine.folioTab === tab && btn.classList.contains('dock-btn')) ? null : tab;
        renderAll();
        break;
      }
      case 'inv-filter':
        engine.invFilter = Number(btn.dataset.cat);
        renderFolio();
        break;
      case 'pick-to-today': {
        const t = getTask(id);
        if (t) {
          t.pool = 0;
          Sound.play('tick');
          renderAll();
          showToast(`已挑入今日：${t.name}`);
        }
        break;
      }
      case 'rec-filter':
        engine.recFilter = btn.dataset.val;
        renderFolio();
        break;
      case 'open-manual-log':
        openManualLogModal();
        break;
      case 'digest-inv': {
        const t = getTask(id);
        if (t) { t.pool = 1; ensurePinnedTask(); renderAll(); showToast('已退回活动清单'); }
        break;
      }
      case 'digest-done': {
        const t = getTask(id);
        if (t) { t.done = true; ensurePinnedTask(); renderAll(); }
        break;
      }
      case 'set-num': {
        const key = btn.dataset.key;
        const delta = Number(btn.dataset.delta);
        const min = Number(btn.dataset.min);
        const max = Number(btn.dataset.max);
        store.settings[key] = Math.min(max, Math.max(min, store.settings[key] + delta));
        if (key === 'focusMin' && engine.state === 'IDLE') engine.targetSec = store.settings.focusMin * 60;
        renderAll();
        break;
      }
      case 'set-strict':
        store.settings.strictMode = btn.dataset.val === '1';
        renderAll();
        showToast(store.settings.strictMode ? '已切换为严格模式（禁暂停）' : '已切换为温和模式');
        break;
      case 'toggle-set': {
        const k = btn.dataset.key;
        store.settings[k] = !store.settings[k];
        renderAll();
        break;
      }
      case 'set-theme':
        store.settings.theme = btn.dataset.val;
        renderAll();
        break;
      case 'rec-resume':
        engine.state = 'FOCUSING';
        engine.recoveryInfo = null;
        engine.surface = store.settings.autoCapsule ? 'capsule' : 'standard';
        startTickLoop();
        renderAll();
        showToast('已从中断前进度继续专注');
        break;
      case 'rec-early':
        recordSession('focus', 'early_done', engine.confirmedSec, 0);
        engine.state = 'IDLE';
        engine.recoveryInfo = null;
        renderAll();
        showToast('已如实保存中断前专注时长（有效番茄数 +0）');
        break;
      case 'rec-abort':
        recordSession('focus', 'aborted', engine.confirmedSec, 0);
        engine.state = 'IDLE';
        engine.recoveryInfo = null;
        renderAll();
        showToast('已作废中断会话');
        break;
    }
  });

  el.closeFolioBtn.onclick = () => {
    engine.folioTab = null;
    renderAll();
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!el.overlay.hidden) closeModal();
      else if (engine.slipOpen) closeSlip();
      else if (engine.folioTab) { engine.folioTab = null; renderAll(); }
    }
  });

  /* ---------- Free Desktop Dragging of FloatTodo Assembly ---------- */
  let drag = null;
  el.win.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('[data-drag-handle]') || e.target.closest('button,input')) return;
    const rect = el.assembly.getBoundingClientRect();
    drag = { sx: e.clientX, sy: e.clientY, left: rect.left, top: rect.top };
    el.assembly.style.right = 'auto';
    el.assembly.style.left = `${rect.left}px`;
    el.assembly.style.top = `${rect.top}px`;
    el.win.setPointerCapture(e.pointerId);
  });
  el.win.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const nx = Math.max(12, Math.min(window.innerWidth - 180, drag.left + (e.clientX - drag.sx)));
    const ny = Math.max(12, Math.min(window.innerHeight - 80, drag.top + (e.clientY - drag.sy)));
    el.assembly.style.left = `${nx}px`;
    el.assembly.style.top = `${ny}px`;
  });
  el.win.addEventListener('pointerup', () => { drag = null; });

  /* ---------- Prototype Director Stage Bar Controls ---------- */
  const wallpapers = [['linen', '书桌'], ['ide', '暗夜IDE'], ['mist', '静雾']];
  let wpIdx = 0;

  document.getElementById('dirThemeBtn').onclick = () => {
    store.settings.theme = store.settings.theme === 'day' ? 'night' : 'day';
    renderAll();
  };
  document.getElementById('dirWallBtn').onclick = (e) => {
    wpIdx = (wpIdx + 1) % wallpapers.length;
    document.body.dataset.wallpaper = wallpapers[wpIdx][0];
    e.target.textContent = `背景: ${wallpapers[wpIdx][1]}`;
  };
  document.querySelectorAll('[data-speed]').forEach((b) => {
    b.onclick = () => {
      engine.speedMultiplier = Number(b.dataset.speed);
      document.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('active', x === b));
      showToast(`时间倍速已切换为 ${engine.speedMultiplier}×`);
    };
  });
  document.getElementById('dirSkipNearEnd').onclick = () => {
    if (engine.state === 'FOCUSING' || engine.state === 'OVERLEARNING' || engine.state === 'SHORT_BREAK' || engine.state === 'LONG_BREAK') {
      engine.confirmedSec = Math.max(0, engine.targetSec - 5);
      updateLiveClockDOM();
      showToast('已推进至剩余 5 秒');
    } else {
      showToast('请先启动番茄或休息计时');
    }
  };
  document.getElementById('dirSimCrash').onclick = simulateCrashRecovery;
  document.getElementById('dirSimLong').onclick = () => {
    engine.cycleIndex = store.settings.cyclesPerLong;
    enterBreak('long');
  };

  /* ---------- Expose clean debug hooks for automated visual screenshot verification ---------- */
  window.__FLOAT_PROTO__ = {
    store,
    engine,
    startFocus,
    pauseFocus,
    enterBreak,
    simulateCrashRecovery,
    toggleSlip,
    openFolio(tab) { engine.folioTab = tab; renderAll(); },
    setSurface(s) { engine.surface = s; renderAll(); },
    setTheme(t) { store.settings.theme = t; renderAll(); },
    setElapsed(sec) { engine.confirmedSec = sec; updateLiveClockDOM(); },
    renderAll
  };

  /* ---------- Optional URL Scene Preset (for direct preview & screenshot verification) ---------- */
  function applyScenePreset() {
    const params = new URLSearchParams(window.location.search);
    const sc = params.get('scene');
    if (!sc) return;
    suppressToast = true;
    if (params.get('theme') === 'night') store.settings.theme = 'night';
    if (params.get('wall')) document.body.dataset.wallpaper = params.get('wall');

    switch (sc) {
      case 'standard':
        engine.surface = 'standard';
        break;
      case 'focus_standard':
        store.settings.autoCapsule = false;
        startFocus(101);
        engine.confirmedSec = 418; // 18:02 remaining
        break;
      case 'capsule':
        startFocus(101);
        engine.confirmedSec = 418;
        engine.surface = 'capsule';
        break;
      case 'capsule_slip':
        startFocus(101);
        engine.confirmedSec = 418;
        engine.surface = 'capsule';
        engine.slipOpen = true;
        el.slip.hidden = false;
        syncSlipKindUI();
        break;
      case 'paused':
        store.settings.autoCapsule = false;
        startFocus(101);
        engine.confirmedSec = 612;
        pauseFocus();
        engine.pausedSec = 94;
        break;
      case 'rest_short':
        engine.lastSessionId = 1;
        enterBreak('short');
        engine.confirmedSec = 68;
        break;
      case 'rest_long':
        engine.cycleIndex = store.settings.cyclesPerLong;
        engine.lastSessionId = 1;
        enterBreak('long');
        engine.confirmedSec = 185;
        break;
      case 'folio_inventory':
        engine.folioTab = 'inventory';
        break;
      case 'folio_records':
        engine.folioTab = 'records';
        break;
      case 'folio_insights':
        engine.folioTab = 'insights';
        break;
      case 'folio_settings':
        engine.folioTab = 'settings';
        break;
      case 'recovery':
        simulateCrashRecovery();
        break;
    }
    renderAll();
    updateLiveClockDOM();
    suppressToast = false;
  }

  /* ---------- Boot ---------- */
  renderAll();
  applyScenePreset();
})();
