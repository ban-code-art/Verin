import type {
  BootstrapState,
  FocusSession,
  SessionFilter,
  SessionPageDto,
  TaskItem
} from '../types/domain';
import { getEffectiveCapsuleSize } from '../motion/capsuleLayout';
import { VERNIER_TICK_PX } from '../motion/vernierDial';
import { computePauseEscalation, type PauseEscalationState } from '../pause/escalation';
import {
  CIRCLE_CIRC,
  CIRCLE_R,
  FOCUS_MAX_LIMIT,
  FOCUS_MIN_LIMIT,
  SVG_BACK,
  SVG_BRAND_MARK,
  SVG_CLOSE,
  SVG_POMO,
  clampFocusMin,
  dayLabel,
  esc,
  fmtClock,
  fmtDur,
  fmtSessionDur,
  fmtShortChartDur,
  fmtTimeRange,
  pad2,
  toLocalDateInputValue,
  toLocalTimeInputValue
} from '../utils/format';

export interface UiViewFlags {
  statsSubTab: 'stats' | 'records';
  statsFilter: SessionFilter;
  statsTrendMetric: 'pomos' | 'duration';
  statsSelectedDay: number | null;
  statsPage: SessionPageDto | null;
  statsLoadingMore: boolean;
  sessionDeleteArmedId: number | null;
  showDoneTasks: boolean;
  showLaterTasks: boolean;
  slipOpen: boolean;
  homeInlineWrite: boolean;
  homeTaskEnterAnim: boolean;
  lowRemainingHint: boolean;
  capTimeRoll: 'none' | 'to-pause' | 'to-focus';
  pauseWarningOpen: boolean;
}

function getTask(state: BootstrapState, id: number | null): TaskItem | null {
  if (!id) return null;
  return state.tasks.find((t) => t.id === id) ?? null;
}

export function openTasks(state: BootstrapState): TaskItem[] {
  return state.tasks.filter((t) => !t.done);
}

export function doneTasks(state: BootstrapState): TaskItem[] {
  return state.tasks.filter((t) => t.done);
}

/* ---------- Surface 1: Mini Focus Capsule (v1 Locked Scheme: 墨匣抽屉 dock) ---------- */
export function renderPauseWarningCard(
  state: BootstrapState,
  escState: PauseEscalationState
): string {
  const { runtime } = state;
  return `
    <div class="pause-warning-card" data-pause-warning-card>
      <div class="pwc-head" data-drag-handle>
        <span class="pwc-badge">
          <span class="status-led paused"></span>
          <span>${esc(escState.stageLabel)}</span>
        </span>
        <span class="pwc-timer" data-live-pause-card-clock>${fmtClock(runtime.taskPausedSec)}</span>
      </div>
      <div class="pwc-body">
        <div class="pwc-title" data-pwc-title>${esc(escState.cardTitle)}</div>
        <div class="pwc-sub" data-pwc-sub>${esc(escState.cardSub)}</div>
      </div>
      <div class="pwc-foot" data-no-drag>
        <button type="button" class="pwc-btn-resume" data-act="warning-resume">立刻回来继续</button>
        <button type="button" class="pwc-btn-collapse" data-act="warning-dismiss">收为胶囊</button>
      </div>
      <div class="pwc-auto-track" aria-hidden="true">
        <div class="pwc-auto-fill" data-pwc-auto-fill></div>
      </div>
    </div>
  `;
}

export function renderCapsule(state: BootstrapState, flags: UiViewFlags): string {
  const { runtime, settings } = state;
  const task = getTask(state, runtime.currentTaskId);
  const isPaused = runtime.state === 'PAUSED';
  const isOver = runtime.state === 'OVERLEARNING';
  const isIdle = runtime.state === 'IDLE';
  const rem = isIdle
    ? settings.focusMin * 60
    : Math.max(0, runtime.targetSec - runtime.confirmedSec);
  const pauseEsc = isPaused
    ? computePauseEscalation(runtime.taskPausedSec, runtime.targetSec, runtime.confirmedSec, task?.name ?? null)
    : null;

  if (isPaused && flags.pauseWarningOpen && pauseEsc) {
    return renderPauseWarningCard(state, pauseEsc);
  }

  const ledCls =
    runtime.state === 'FOCUSING'
      ? 'focusing'
      : isPaused
        ? 'paused'
        : isOver
          ? 'overlearning'
          : '';
  const showClock = isPaused || settings.capsuleShowTime;
  const clockDisplay = isPaused ? fmtClock(runtime.taskPausedSec) : fmtClock(rem);
  const rollCls =
    flags.capTimeRoll === 'to-pause'
      ? 'is-roll-to-pause'
      : flags.capTimeRoll === 'to-focus'
        ? 'is-roll-to-focus'
        : '';
  const useMarquee = Boolean(isPaused && pauseEsc && pauseEsc.stage >= 2);
  const plainTitle = `${isOver ? '复盘 · ' : isPaused ? '已停滞 · ' : ''}${task ? esc(task.name) : '自由专注'}`;
  const taskLineHtml =
    useMarquee && pauseEsc
      ? `<span class="cap-task" data-cap-marquee><span class="cap-marquee-item">${esc(pauseEsc.marqueeCopy)}</span><span class="cap-marquee-item" aria-hidden="true">${esc(pauseEsc.marqueeCopy)}</span></span>`
      : `<span class="cap-task-track" data-cap-loop-track><span class="cap-task">${plainTitle}</span><span class="cap-task-clone" aria-hidden="true">${plainTitle}</span></span>`;

  const statusSymbolHtml = isIdle
    ? `<button type="button" class="cap-idle-play" data-act="start-focus" data-tip="开始专注" aria-label="开始专注"><svg viewBox="0 0 16 16"><path d="M4.2 2.8l9.2 5.2-9.2 5.2z"/></svg></button>`
    : `<span class="status-led ${ledCls}"></span>`;

  return `
    <div class="cap-bar" data-drag-handle data-hscheme="dock">
      <span class="cap-specular-track" aria-hidden="true"></span>
      <svg class="cap-corner-arc nw" viewBox="0 0 22 22" aria-hidden="true"><path d="M 3.5 15.5 A 12 12 0 0 1 15.5 3.5"/></svg>
      <svg class="cap-corner-arc ne" viewBox="0 0 22 22" aria-hidden="true"><path d="M 3.5 15.5 A 12 12 0 0 1 15.5 3.5"/></svg>
      <svg class="cap-corner-arc sw" viewBox="0 0 22 22" aria-hidden="true"><path d="M 3.5 15.5 A 12 12 0 0 1 15.5 3.5"/></svg>
      <svg class="cap-corner-arc se" viewBox="0 0 22 22" aria-hidden="true"><path d="M 3.5 15.5 A 12 12 0 0 1 15.5 3.5"/></svg>

      <div class="cap-status-group">
        ${statusSymbolHtml}
        ${showClock ? `<span class="cap-time ${rollCls}" data-live-clock>${clockDisplay}</span>` : ''}
      </div>

      <div class="cap-task-area">
        <span class="cap-inline-status">${statusSymbolHtml}</span>
        <span class="cap-task-wrap ${useMarquee ? 'is-marquee' : ''}">
          ${taskLineHtml}
        </span>
      </div>

      <div class="cap-bay" data-no-drag>
        <span class="cap-bay-tray" aria-hidden="true"></span>
        <span class="cap-pill-hl" aria-hidden="true"></span>

        <div class="cap-tools">
          ${
            isIdle
              ? `
            <button class="cap-btn" data-act="start-focus" data-tip="开始专注" aria-label="开始专注">
              <svg class="cap-play-icon" viewBox="0 0 20 20"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
            </button>
          `
              : isPaused
                ? `
            <button class="cap-btn" data-act="resume-focus" data-tip="继续专注" aria-label="继续专注">
              <svg class="cap-play-icon" viewBox="0 0 20 20"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
            </button>
          `
                : runtime.state === 'FOCUSING'
                  ? `
            <button class="cap-btn ${settings.strictMode ? 'is-locked' : ''}" data-act="pause-focus" data-tip="${settings.strictMode ? '严格模式已锁定暂停' : '暂停专注'}" aria-label="暂停专注">
              <svg viewBox="0 0 20 20"><path d="M7 5v10M13 5v10"/></svg>
            </button>
          `
                  : ''
          }
          ${
            runtime.state === 'FOCUSING' || runtime.state === 'OVERLEARNING'
              ? `
            <button class="cap-btn" data-act="${isOver ? 'finish-overlearning' : 'finish-focus'}" data-tip="${isOver ? '结束复盘' : '结束本轮专注'}" aria-label="${isOver ? '结束复盘' : '结束本轮专注'}">
              <svg viewBox="0 0 20 20"><rect x="5.5" y="5.5" width="9" height="9" rx="2.2"/></svg>
            </button>
          `
              : ''
          }
          <button class="cap-btn" data-act="to-standard" data-tip="展开主界面" aria-label="展开主界面">
            <svg viewBox="0 0 20 20"><path d="M7 4H4v3M13 16h3v-3M4 4l4.5 4.5M16 16l-4.5-4.5"/></svg>
          </button>
        </div>

        <span class="cap-sep" aria-hidden="true"></span>

        <button class="cap-plus ${flags.slipOpen ? 'is-open' : ''}" data-act="toggle-slip" data-tip="记下打断" aria-label="记下打断">
          <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
        </button>
      </div>
    </div>
  `;
}

/* ---------- Surface 2: Full Rest Horizon (212x212 Ring, Zero Overlap) ---------- */
export function renderRest(state: BootstrapState): string {
  const { runtime, settings, stats } = state;
  const isLong =
    runtime.state === 'LONG_BREAK' ||
    (runtime.state === 'BREAK_DONE' && runtime.lastBreakKind === 'long');
  const isDone = runtime.state === 'BREAK_DONE';
  const rem = isDone ? 0 : Math.max(0, runtime.targetSec - runtime.confirmedSec);
  const pct = isDone
    ? 1
    : Math.max(0, Math.min(1, runtime.confirmedSec / Math.max(1, runtime.targetSec)));

  let pipsStr = '';
  const filledCycles = Math.min(settings.cyclesPerLong, Math.max(1, runtime.cycleIndex));
  for (let i = 0; i < settings.cyclesPerLong; i++) {
    pipsStr += i < filledCycles ? '●' : '○';
  }

  return `
    <div class="rest-screen ${isLong ? 'is-long' : ''}">
      <div class="rest-tide" data-choreo="rest-tide" aria-hidden="true"></div>

      <svg class="rest-circle-svg" viewBox="0 0 212 212" aria-hidden="true">
        <circle class="rest-circle-track" cx="106" cy="106" r="${CIRCLE_R}" />
        <circle class="rest-circle-progress" cx="106" cy="106" r="${CIRCLE_R}" stroke-dasharray="${CIRCLE_CIRC.toFixed(1)}" stroke-dashoffset="${(CIRCLE_CIRC * pct).toFixed(1)}" />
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
          ${
            isDone
              ? '随时开启下一个专注周期'
              : isLong
                ? '离开座位走动一下，让思绪自然沉淀'
                : '移开视线远眺窗外，喝口水，不必惦记待办'
          }
        </div>
        <div class="rest-badge" data-choreo="rest-badge">
          <span style="letter-spacing:2.5px">${pipsStr}</span>
          <span>${isLong ? `已完成一组 ${settings.cyclesPerLong} 番茄` : `今日已完成 ${stats.todayPomos} 番茄`}</span>
        </div>
      </div>

      <div class="rest-actions" data-choreo="rest-actions" data-no-drag>
        ${
          isDone
            ? `
          <button class="btn ${isLong ? 'indigo' : 'celadon'}" data-act="start-next-focus">开始下一番茄</button>
          <button class="btn subtle" data-act="to-standard">返回主页</button>
        `
            : `
          <button class="btn subtle" data-act="extend-break" data-min="${isLong ? 5 : 2}">+${isLong ? 5 : 2} 分钟</button>
          <button class="btn ghost" data-act="skip-break">跳过休息</button>
        `
        }
      </div>
    </div>
  `;
}

/* ---------- Surface 3: Standard Main Home (Vernier Dial + Active ±5m) ---------- */
export function renderHome(state: BootstrapState, flags: UiViewFlags): string {
  const { runtime, settings, stats } = state;
  const task = getTask(state, runtime.currentTaskId);
  const isRunning = runtime.state === 'FOCUSING';
  const isPaused = runtime.state === 'PAUSED';
  const isOver = runtime.state === 'OVERLEARNING';
  const isBusy = isRunning || isPaused || isOver;
  const focusMin = clampFocusMin(settings.focusMin);
  const rem = isBusy ? Math.max(0, runtime.targetSec - runtime.confirmedSec) : focusMin * 60;

  let vernierHtml = '';
  if (!isBusy) {
    let dialTicks = '';
    for (let m = FOCUS_MIN_LIMIT; m <= FOCUS_MAX_LIMIT; m++) {
      const x = (m - FOCUS_MIN_LIMIT) * VERNIER_TICK_PX;
      const is10 = m % 10 === 0;
      const is5 = !is10 && m % 5 === 0;
      const cls = is10 ? 'is-10' : is5 ? 'is-5' : '';
      const showLabel = is10 || is5;
      dialTicks += `<span class="vd-tick ${cls}" style="left:${x}px"><i class="vd-line"></i>${showLabel ? `<b class="vd-num">${m}</b>` : ''}</span>`;
    }
    vernierHtml = `
      <div class="vernier-block" data-choreo="home-vernier" data-no-drag>
        <div class="vernier-dial" id="vernierDial" role="slider" tabindex="0"
             aria-label="学习时长调节刻度尺（25 至 90 分钟）"
             aria-valuemin="${FOCUS_MIN_LIMIT}" aria-valuemax="${FOCUS_MAX_LIMIT}" aria-valuenow="${focusMin}">
          <span class="vernier-edge-stop left" aria-hidden="true"></span>
          <span class="vernier-edge-stop right" aria-hidden="true"></span>
          <div class="vernier-viewport">
            <div class="vernier-tape" style="width:${(FOCUS_MAX_LIMIT - FOCUS_MIN_LIMIT) * VERNIER_TICK_PX + 2}px">${dialTicks}</div>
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
    for (let i = 0; i <= 25; i++) {
      ticks += `<i class="v-tick ${i % 5 === 0 ? 'major' : ''}"></i>`;
    }
    const activeTargetMin = Math.max(1, Math.round(runtime.targetSec / 60));
    const minAllowed = Math.max(5, Math.ceil((runtime.confirmedSec + 30) / 60));
    const pct = Math.max(0, Math.min(1, runtime.confirmedSec / Math.max(1, runtime.targetSec)));
    const stepLabels = [0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => pad2(Math.round(activeTargetMin * r)));
    vernierHtml = `
      <div class="vernier-block" data-choreo="home-vernier" data-no-drag>
        <div class="vernier-track" id="vernierTrack">
          <div class="vernier-fill" data-vernier-fill style="width:${(pct * 100).toFixed(2)}%"></div>
          <div class="vernier-ticks">${ticks}</div>
          <div class="vernier-needle" data-vernier-needle style="left:${(pct * 100).toFixed(2)}%"></div>
        </div>
        <div class="vernier-nums">${stepLabels.map((l) => `<span>${l}</span>`).join('')}</div>
        ${
          isRunning || isPaused
            ? `
          <div class="vernier-active-adjust">
            <button type="button" class="va-chip" data-act="adjust-focus" data-delta="-5" ${activeTargetMin <= minAllowed ? 'disabled' : ''} title="缩短本次目标 5 分钟">−5m</button>
            <span class="va-label">目标 ${activeTargetMin}m</span>
            <button type="button" class="va-chip" data-act="adjust-focus" data-delta="5" ${activeTargetMin >= FOCUS_MAX_LIMIT ? 'disabled' : ''} title="延长本次目标 5 分钟">+5m</button>
            <button type="button" class="va-chip va-reset ${flags.lowRemainingHint ? 'is-low-hint' : ''}" data-act="reset-active-round" title="一键重置本轮，回到刻度尺重设时长">↺ 重置新轮</button>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  const clampedCycle = Math.min(settings.cyclesPerLong, runtime.cycleIndex);
  let dots = '<span class="cycle-dots">';
  for (let i = 0; i < settings.cyclesPerLong; i++) {
    dots += `<i class="cycle-dot ${i < clampedCycle ? 'done' : i === clampedCycle && isBusy ? 'active' : ''}"></i>`;
  }
  dots += '</span>';

  const statusText = isRunning
    ? '专注中'
    : isPaused
      ? '已暂停'
      : isOver
        ? '复盘收尾'
        : settings.strictMode
          ? '就绪 · 严格'
          : '就绪';
  const ledCls = isRunning ? 'focusing' : isPaused ? 'paused' : isOver ? 'overlearning' : '';
  const [clockM, clockS] = (isBusy ? fmtClock(rem) : `${pad2(focusMin)}:00`).split(':');

  return `
    <header class="home-header" data-choreo="home-top" data-drag-handle>
      <div class="status-cluster">
        <span class="status-led ${ledCls}"></span>
        <span>${statusText}</span>
        ${isPaused ? `<span data-live-pause>· ${fmtClock(runtime.taskPausedSec)}</span>` : ''}
        ${dots}
      </div>
      <div class="home-header-tools" data-no-drag>
        <button class="icon-btn" data-act="to-capsule" title="收束为悬浮胶囊" aria-label="收束为悬浮胶囊">
          <svg viewBox="0 0 20 20"><rect x="3" y="6.5" width="14" height="7" rx="3.5"/><circle cx="6.5" cy="10" r="1" fill="currentColor" stroke="none"/><path d="M9.5 10h4.5"/></svg>
        </button>
        <button class="icon-btn ${settings.pinned ? 'is-active' : ''}" data-act="toggle-pin" title="${settings.pinned ? '已始终置顶' : '已贴回桌面'}" aria-label="切换置顶">
          <svg viewBox="0 0 20 20"><path d="M12.5 3.5l4 4-2.5 1-3.5 3.5v3L5 9.5h3l3.5-3.5zM7.5 12.5L3.5 16.5"/></svg>
        </button>
        <button class="icon-btn" data-act="hide-window" title="隐藏至托盘 (${esc(state.effectiveHotkey)})" aria-label="隐藏至托盘">
          <svg viewBox="0 0 20 20"><path d="M5 13.5h10"/></svg>
        </button>
      </div>
    </header>

    <section class="home-hero">
      <div class="home-task-slot" data-choreo="home-task" data-no-drag>
        ${
          flags.homeInlineWrite
            ? `
          <form class="home-inline-task-form" id="homeInlineTaskForm">
            <input type="text" id="homeInlineTaskInput" placeholder="已清空待办 · 直接写下下一个目标，回车确认…" maxlength="100" autocomplete="off" />
            <button type="submit" class="home-inline-submit" aria-label="确认添加">↵</button>
          </form>
        `
            : `
          <div class="home-task-row ${flags.homeTaskEnterAnim ? 'is-entering' : ''}" data-home-task-row>
            ${
              task && !task.done && !isOver
                ? `<button type="button" class="task-strike-btn" data-act="quick-complete-task" title="划掉当前任务" aria-label="划掉当前任务"><svg viewBox="0 0 20 20"><path d="M5 10.5l3.5 3.5 6.5-7"/></svg></button>`
                : ''
            }
            <button class="current-task-trigger ${!task ? 'is-empty' : ''}" data-act="open-switcher">
              <span class="current-task-text">${task ? esc(task.name) : openTasks(state).length === 0 ? '自由专注 · 点击写下新任务' : '自由专注 · 点击选择任务'}</span>
              <svg viewBox="0 0 20 20"><path d="M6 8l4 4 4-4"/></svg>
            </button>
            ${task && !task.done && !isOver ? '<span class="task-slot-spacer" aria-hidden="true"></span>' : ''}
          </div>
        `
        }
      </div>

      <div class="hero-clock" data-choreo="home-clock" data-no-drag data-live-clock><span class="hc-min">${clockM}</span><span class="hc-colon">:</span><span class="hc-sec">${clockS}</span></div>

      ${vernierHtml}

      <div class="hero-actions" data-choreo="home-actions" data-no-drag>
        ${
          !isBusy
            ? `
          <button class="btn primary" data-act="start-focus">
            <svg viewBox="0 0 20 20" style="width:13px;height:13px;fill:currentColor;stroke:none"><path d="M6 4.5l10 5.5-10 5.5z"/></svg>
            开始专注
          </button>
        `
            : isRunning
              ? `
          <button class="btn subtle ${settings.strictMode ? 'is-locked' : ''}" data-act="pause-focus" title="${settings.strictMode ? '严格模式下不可暂停（在设置中可切回温和模式）' : '暂停专注 (Space)'}">暂停</button>
          <button class="btn primary" data-act="finish-focus">完成</button>
          <button class="btn ghost" data-act="abort-focus">放弃</button>
          <button class="icon-btn ${flags.slipOpen ? 'is-active' : ''}" data-act="toggle-slip" title="记下打断">
            <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>
          </button>
        `
              : isPaused
                ? `
          <button class="btn primary" data-act="resume-focus">继续专注</button>
          <button class="btn ghost" data-act="abort-focus">放弃</button>
        `
                : `
          <button class="btn subtle" data-act="finish-overlearning">结束复盘</button>
        `
        }
      </div>

      ${
        isBusy && task && task.subs.length
          ? `
        <div class="active-step-peek" data-choreo="home-steps" data-no-drag>
          ${task.subs
            .map(
              (s) =>
                `<div class="step-row ${s.done ? 'done' : ''}" data-act="toggle-sub" data-id="${task.id}" data-sub-id="${s.id}"><span class="step-check">${s.done ? '✓' : ''}</span><span>${esc(s.text)}</span></div>`
            )
            .join('')}
        </div>
      `
          : ''
      }
    </section>

    <div class="home-today-wrap" data-choreo="home-today" data-no-drag>
      <button type="button" class="home-today-line" data-act="goto" data-view="stats" title="查看今日记录与统计">${SVG_POMO}<span>今日 ${stats.todayPomos} 番茄 · ${fmtDur(stats.todaySec)}</span></button>
    </div>

    <nav class="home-nav" data-choreo="home-nav" data-no-drag>
      <button class="home-nav-btn" data-act="goto" data-view="tasks"><svg viewBox="0 0 20 20"><path d="M4.5 6h11M4.5 10.5h11M4.5 15h7"/></svg> 任务 <span class="nav-count">${openTasks(state).length}</span></button>
      <button class="home-nav-btn" data-act="goto" data-view="stats"><svg viewBox="0 0 20 20"><path d="M4.5 15V9.5M10 15V5M15.5 15v-3.5"/></svg> 记录</button>
      <button class="home-nav-btn" data-act="goto" data-view="settings"><svg viewBox="0 0 20 20"><path d="M4 6h4m4 0h4M4 14h8m4 0h0"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="14" r="2"/></svg> 设置</button>
    </nav>
  `;
}

/* ---------- Secondary Page 1: Tasks & Later ---------- */
export function renderTasksPage(state: BootstrapState, flags: UiViewFlags): string {
  const active = openTasks(state);
  const completed = doneTasks(state);
  const curId = state.runtime.currentTaskId;

  return `
    <header class="subpage-header" data-drag-handle>
      <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
      <span class="subpage-title">任务</span>
      <div class="subpage-right" data-no-drag><button class="text-action" data-act="new-task-page">+ 新建</button></div>
    </header>
    <div class="subpage-body">
      <form class="add-task-bar" id="taskQuickForm">
        <input type="text" id="taskQuickInput" placeholder="想学什么？输入后按回车直接添加…" maxlength="100" autocomplete="off" />
        <button type="submit" class="icon-btn" style="width:26px;height:26px" aria-label="添加任务"><svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg></button>
      </form>
      ${
        active.length
          ? `<div class="task-list">${active
              .map(
                (t) => `
        <div class="task-item ${t.id === curId ? 'is-selected' : ''}">
          <button class="check-btn" data-act="toggle-task" data-id="${t.id}" aria-label="标为完成"></button>
          <div class="task-content" data-act="select-and-back" data-id="${t.id}">
            <div class="task-name">${esc(t.name)}</div>
            <div class="task-submeta">${t.id === curId ? '<span class="current-pill">当前专注</span>' : ''}${t.donePomo ? `<span>${t.donePomo} 番茄</span>` : ''}${t.subs.length ? `<span>步骤 ${t.subs.filter((x) => x.done).length}/${t.subs.length}</span>` : ''}</div>
          </div>
          <div class="task-row-actions">
            <button class="icon-btn" data-act="edit-task" data-id="${t.id}" aria-label="编辑任务"><svg viewBox="0 0 20 20" style="width:14px;height:14px"><path d="M13.5 3.5l3 3-9.5 9.5H4v-3z"/></svg></button>
            <button class="icon-btn" data-act="delete-task" data-id="${t.id}" aria-label="删除任务"><svg viewBox="0 0 20 20" style="width:14px;height:14px"><path d="M4.5 6h11M8 6V4.5h4V6M6.5 6l.7 9.5h5.6l.7-9.5"/></svg></button>
          </div>
        </div>
      `
              )
              .join('')}</div>`
          : '<div class="empty-state">还没有学习任务<br/>在上方输入一件想做的事即可开始</div>'
      }
      ${
        state.laterItems.length
          ? `<div class="section-fold"><button class="fold-btn" data-act="toggle-later-fold">${flags.showLaterTasks ? '▾' : '▸'} 稍后处理 (${state.laterItems.length})</button>${
              flags.showLaterTasks
                ? `<div class="task-list" style="margin-top:6px">${state.laterItems
                    .map(
                      (l) =>
                        `<div class="task-item"><div class="task-content"><div class="task-name" style="font-weight:400">${esc(l.text)}</div></div><button class="text-action" style="font-size:11.5px" data-act="later-to-task" data-id="${l.id}">转为任务</button><button class="icon-btn" data-act="later-remove" data-id="${l.id}" aria-label="移除">${SVG_CLOSE}</button></div>`
                    )
                    .join('')}</div>`
                : ''
            }</div>`
          : ''
      }
      ${
        completed.length
          ? `<div class="section-fold"><button class="fold-btn" data-act="toggle-done-fold">${flags.showDoneTasks ? '▾' : '▸'} 已完成 (${completed.length})</button>${
              flags.showDoneTasks
                ? `<div class="task-list" style="margin-top:6px">${completed
                    .map(
                      (t) =>
                        `<div class="task-item is-done"><button class="check-btn" data-act="toggle-task" data-id="${t.id}" aria-label="恢复未完成">✓</button><div class="task-content" data-act="edit-task" data-id="${t.id}"><div class="task-name">${esc(t.name)}</div></div><button class="icon-btn" data-act="delete-task" data-id="${t.id}" aria-label="删除">${SVG_CLOSE}</button></div>`
                    )
                    .join('')}</div>`
                : ''
            }</div>`
          : ''
      }
    </div>
  `;
}

/* ---------- Secondary Page 2: Task Create / Edit ---------- */
export function renderTaskEditPage(state: BootstrapState, id: number): string {
  const t = id ? getTask(state, id) : null;
  return `
    <header class="subpage-header" data-drag-handle>
      <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
      <span class="subpage-title">${t ? '编辑任务' : '新建任务'}</span>
      <div class="subpage-right"></div>
    </header>
    <div class="subpage-body">
      <form class="form-stack" id="taskEditForm" data-id="${id || 0}">
        <div class="field-group"><label class="field-label" for="teName">任务名称</label><input class="field-box" id="teName" value="${t ? esc(t.name) : ''}" required maxlength="100" /></div>
        <div class="field-group"><label class="field-label" for="teNote">备注（选填）</label><textarea class="field-box" id="teNote" rows="2" maxlength="1000">${t ? esc(t.note) : ''}</textarea></div>
        <div class="field-group"><label class="field-label" for="teSubs">检查子步骤（每行一项）</label><textarea class="field-box" id="teSubs" rows="3">${t ? esc(t.subs.map((x) => x.text).join('\n')) : ''}</textarea></div>
        <div class="form-footer">
          <div>${t ? `<button type="button" class="btn danger-ghost" data-act="delete-task-and-back" data-id="${t.id}">删除任务</button>` : ''}</div>
          <div style="display:flex;gap:8px"><button type="button" class="btn ghost" data-act="back">取消</button><button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存</button></div>
        </div>
      </form>
    </div>
  `;
}

const SESSION_TAG_MAP: Record<string, string> = {
  completed: '完整',
  early_done: '提前结束',
  aborted: '已结束',
  skipped: '已跳过'
};

function sessionBadgeInfo(s: FocusSession): { cls: string; label: string } {
  if (s.source === 'manual') return { cls: 'manual', label: '补录' };
  return { cls: s.status, label: SESSION_TAG_MAP[s.status] ?? s.status };
}

export function formatTrendDayDetail(
  bar: { statDay: number; pomos: number; focusSec: number; validCount: number }
): string {
  const countText = bar.validCount > 0 ? `（${bar.validCount} 次有效）` : '';
  return `${dayLabel(bar.statDay)} · ${bar.pomos} 番茄 · ${fmtDur(bar.focusSec)}${countText}`;
}

/* ---------- Secondary Page 3: Stats & Focus Records (100% Real SQLite Data) ---------- */
export function renderStatsPage(state: BootstrapState, flags: UiViewFlags): string {
  const { stats, sessions } = state;
  const metric = flags.statsTrendMetric;
  const fallbackFocus = sessions.filter(
    (s) =>
      s.kind === 'focus' &&
      (flags.statsFilter === 'all' || s.status === 'completed' || s.status === 'early_done')
  );
  const pageItems = flags.statsPage ? flags.statsPage.items : fallbackFocus;
  const totalCount = flags.statsPage ? flags.statsPage.total : fallbackFocus.length;
  const hasMore = flags.statsPage ? flags.statsPage.hasMore : false;

  let body = '';
  if (flags.statsSubTab === 'stats') {
    const maxVal =
      metric === 'pomos'
        ? Math.max(4, ...stats.bars.map((b) => b.pomos))
        : Math.max(3600, ...stats.bars.map((b) => b.focusSec));
    const selectedBar =
      stats.bars.find((b) => b.statDay === flags.statsSelectedDay) ??
      stats.bars.find((b) => b.isToday) ??
      stats.bars[stats.bars.length - 1];

    body = `
      <div class="stat-strip">
        <div><div class="stat-num">${fmtDur(stats.todaySec)}</div><div class="stat-label">今日专注</div></div>
        <div title="滚动近 7 个自然日有效专注总时长"><div class="stat-num">${fmtDur(stats.weekSec)}</div><div class="stat-label">本周累计</div></div>
        <div><div class="stat-num">${stats.todayPomos}</div><div class="stat-label">今日番茄</div></div>
      </div>
      <div class="trend-section">
        <div class="trend-head">
          <span>近 7 日趋势</span>
          <div class="mini-seg" role="tablist" aria-label="趋势指标切换">
            <button type="button" role="tab" aria-selected="${metric === 'pomos' ? 'true' : 'false'}" class="${metric === 'pomos' ? 'is-active' : ''}" data-act="stats-trend-metric" data-val="pomos">番茄数</button>
            <button type="button" role="tab" aria-selected="${metric === 'duration' ? 'true' : 'false'}" class="${metric === 'duration' ? 'is-active' : ''}" data-act="stats-trend-metric" data-val="duration">专注时长</button>
          </div>
        </div>
        <div class="trend-bars">${stats.bars
          .map((b) => {
            const rawVal = metric === 'pomos' ? b.pomos : b.focusSec;
            const valLabel = metric === 'pomos' ? (b.pomos ? String(b.pomos) : '') : fmtShortChartDur(b.focusSec);
            const barH = Math.max(4, Math.round((rawVal / maxVal) * 64));
            const isSelected = selectedBar?.statDay === b.statDay;
            const detail = formatTrendDayDetail(b);
            return `<button type="button" class="t-col ${isSelected ? 'is-selected' : ''}" data-act="stats-pick-day" data-day="${b.statDay}" data-detail="${esc(detail)}" aria-pressed="${isSelected ? 'true' : 'false'}" title="${esc(detail)}"><span class="t-val">${esc(valLabel)}</span><div class="t-bar ${b.isToday ? 'today' : ''} ${rawVal > 0 ? 'filled' : ''}" style="height:${barH}px"></div><span class="t-day">${esc(b.label)}</span></button>`;
          })
          .join('')}</div>
        ${selectedBar ? `<div class="trend-detail-line" id="trendDetailLine">${esc(formatTrendDayDetail(selectedBar))}</div>` : ''}
      </div>
    `;
  } else {
    body = `
      <div class="records-toolbar">
        <div class="mini-seg" role="tablist" aria-label="记录筛选">
          <button type="button" role="tab" aria-selected="${flags.statsFilter === 'all' ? 'true' : 'false'}" class="${flags.statsFilter === 'all' ? 'is-active' : ''}" data-act="stats-filter" data-val="all">全部</button>
          <button type="button" role="tab" aria-selected="${flags.statsFilter === 'valid' ? 'true' : 'false'}" class="${flags.statsFilter === 'valid' ? 'is-active' : ''}" data-act="stats-filter" data-val="valid">仅有效</button>
        </div>
        <span class="records-count">共 ${totalCount} 条</span>
      </div>
    `;
    if (!pageItems.length) {
      body +=
        flags.statsFilter === 'valid'
          ? '<div class="empty-state">暂无有效专注记录<br/>切换「全部」或完成一次番茄后查看</div>'
          : '<div class="empty-state">暂无专注记录<br/>完成一次番茄或点击右上角补录即可查看</div>';
    } else {
      const grouped = new Map<number, FocusSession[]>();
      for (const s of pageItems) {
        const list = grouped.get(s.statDay) ?? [];
        list.push(s);
        grouped.set(s.statDay, list);
      }
      for (const [day, list] of grouped.entries()) {
        const exactDaySec = flags.statsPage?.dayTotals[String(day)];
        const dSec =
          exactDaySec !== undefined
            ? exactDaySec
            : list
                .filter((x) => x.status === 'completed' || x.status === 'early_done')
                .reduce((a, b) => a + b.actualSec, 0);
        body +=
          `<div class="day-divider"><strong>${dayLabel(day)}</strong><span>${fmtDur(dSec)}</span></div>` +
          list
            .map((s) => {
              const badge = sessionBadgeInfo(s);
              const pausePart = s.pauseCount
                ? ` · 暂停 ${s.pauseCount} 次${s.pausedSec > 0 ? `（${fmtSessionDur(s.pausedSec)}）` : ''}`
                : '';
              return `<button type="button" class="log-row" data-act="open-session" data-id="${s.id}"><div class="log-main"><div class="log-title">${esc(s.taskTitleSnapshot)}</div><div class="log-meta">${fmtTimeRange(s.startedAt, s.endedAt)} · ${fmtSessionDur(s.actualSec)}${pausePart}</div>${s.note ? `<div class="log-note-preview">${esc(s.note)}</div>` : ''}</div><span class="log-tag ${badge.cls}">${badge.label}</span></button>`;
            })
            .join('');
      }
      if (hasMore) {
        body += `<div class="records-more-wrap"><button type="button" class="btn subtle records-more-btn" data-act="stats-load-more" ${flags.statsLoadingMore ? 'disabled' : ''}>${flags.statsLoadingMore ? '加载中…' : `加载更多（已显示 ${pageItems.length} / 共 ${totalCount} 条）`}</button></div>`;
      }
    }
  }

  return `
    <header class="subpage-header" data-drag-handle>
      <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
      <span class="subpage-title">记录与统计</span>
      <div class="subpage-right" data-no-drag><button class="text-action" data-act="goto" data-view="manual-log">+ 补录</button></div>
    </header>
    <div class="subpage-body">
      <div class="seg-tabs" role="tablist" aria-label="记录视图">
        <button type="button" role="tab" aria-selected="${flags.statsSubTab === 'stats' ? 'true' : 'false'}" class="seg-tab ${flags.statsSubTab === 'stats' ? 'is-active' : ''}" data-act="stats-tab" data-val="stats">概览</button>
        <button type="button" role="tab" aria-selected="${flags.statsSubTab === 'records' ? 'true' : 'false'}" class="seg-tab ${flags.statsSubTab === 'records' ? 'is-active' : ''}" data-act="stats-tab" data-val="records">学习记录</button>
      </div>
      ${body}
    </div>
  `;
}

/* ---------- Secondary Page 4: Manual Session Log ---------- */
export function renderManualLogPage(state: BootstrapState): string {
  const curId = state.runtime.currentTaskId;
  const active = openTasks(state);
  const completed = doneTasks(state);
  const now = new Date();
  const todayStr = toLocalDateInputValue(now);
  const timeStr = toLocalTimeInputValue(now);
  const taskOptions = [
    '<option value="0">自由专注</option>',
    active.length
      ? `<optgroup label="进行中">${active
          .map((t) => `<option value="${t.id}" ${t.id === curId ? 'selected' : ''}>${esc(t.name)}</option>`)
          .join('')}</optgroup>`
      : '',
    completed.length
      ? `<optgroup label="已完成">${completed
          .map((t) => `<option value="${t.id}" ${t.id === curId ? 'selected' : ''}>${esc(t.name)}</option>`)
          .join('')}</optgroup>`
      : ''
  ].join('');

  return `
    <header class="subpage-header" data-drag-handle>
      <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
      <span class="subpage-title">补录专注</span>
      <div class="subpage-right"></div>
    </header>
    <div class="subpage-body">
      <form class="form-stack" id="manualLogForm">
        <div class="field-group">
          <label class="field-label" for="mlTask">对应任务</label>
          <select class="field-box" id="mlTask">${taskOptions}</select>
        </div>
        <div class="field-group">
          <label class="field-label" for="mlMin">实际专注时长（分钟）</label>
          <input class="field-box" type="number" id="mlMin" value="25" min="5" max="180" step="1" />
          <div class="ml-presets" role="group" aria-label="快捷时长">
            ${[15, 25, 45, 60]
              .map(
                (m) =>
                  `<button type="button" class="ml-chip ${m === 25 ? 'is-active' : ''}" data-ml-preset="${m}">${m}m</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="field-group">
          <label class="field-label">补录日期与结束时间</label>
          <div class="ml-date-row">
            <div class="mini-seg" role="tablist" aria-label="补录日期">
              <button type="button" role="tab" aria-selected="true" class="is-active" data-ml-date-mode="today">今天</button>
              <button type="button" role="tab" aria-selected="false" data-ml-date-mode="yesterday">昨天</button>
              <button type="button" role="tab" aria-selected="false" data-ml-date-mode="custom">自选</button>
            </div>
            <input class="field-box ml-time-input" type="time" id="mlTime" value="${timeStr}" aria-label="结束时间" />
          </div>
          <input class="field-box" type="date" id="mlDate" value="${todayStr}" max="${todayStr}" hidden aria-label="补录日期" />
          <div class="ml-preview" id="mlRangePreview"></div>
        </div>
        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="mlNote">备注（选填）</label>
            <span class="field-counter" id="mlNoteCount">0/200</span>
          </div>
          <input class="field-box" id="mlNote" maxlength="200" placeholder="记录本次离线学习要点…" />
        </div>
        <div class="form-footer"><span></span><div style="display:flex;gap:8px"><button type="button" class="btn ghost" data-act="back">取消</button><button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存补录</button></div></div>
      </form>
    </div>
  `;
}

/* ---------- Secondary Page 5: Session Detail ---------- */
export function renderSessionDetailPage(
  state: BootstrapState,
  id: number,
  flags: UiViewFlags
): string {
  const s =
    flags.statsPage?.items.find((x) => x.id === id) ??
    state.sessions.find((x) => x.id === id);
  if (!s) {
    return `
      <header class="subpage-header" data-drag-handle>
        <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
        <span class="subpage-title">记录详情</span>
        <div class="subpage-right"></div>
      </header>
      <div class="empty-state">记录不存在</div>
    `;
  }
  const badge = sessionBadgeInfo(s);
  const creditText =
    s.pomoCredit > 0
      ? `+${s.pomoCredit} 完整番茄`
      : s.source === 'manual'
        ? '不计番茄（补录）'
        : s.status === 'early_done'
          ? '不计番茄（提前结束）'
          : '未计入有效专注';
  const pauseText =
    s.pauseCount > 0
      ? `暂停 ${s.pauseCount} 次${s.pausedSec > 0 ? ` · ${fmtSessionDur(s.pausedSec)}` : ''}`
      : '未暂停';
  const durMeta =
    s.source === 'manual'
      ? `${fmtSessionDur(s.actualSec)} · 手动补录`
      : `${fmtSessionDur(s.actualSec)} / 目标 ${fmtDur(s.targetSec)}`;
  const deleteArmed = flags.sessionDeleteArmedId === s.id;

  return `
    <header class="subpage-header" data-drag-handle>
      <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
      <span class="subpage-title">记录详情</span>
      <div class="subpage-right"></div>
    </header>
    <div class="subpage-body">
      <form class="form-stack" id="sessionDetailForm" data-id="${s.id}">
        <div class="session-detail-head">
          <div class="session-detail-title">${esc(s.taskTitleSnapshot)}</div>
          <span class="log-tag ${badge.cls}">${badge.label}</span>
        </div>
        <div class="session-meta-grid">
          <div class="session-meta-cell">
            <span class="session-meta-k">日期与时段</span>
            <strong class="session-meta-v">${dayLabel(s.statDay)} · ${fmtTimeRange(s.startedAt, s.endedAt)}</strong>
          </div>
          <div class="session-meta-cell">
            <span class="session-meta-k">专注时长</span>
            <strong class="session-meta-v">${durMeta}</strong>
          </div>
          <div class="session-meta-cell">
            <span class="session-meta-k">番茄计入</span>
            <strong class="session-meta-v">${creditText}</strong>
          </div>
          <div class="session-meta-cell">
            <span class="session-meta-k">暂停记录</span>
            <strong class="session-meta-v">${pauseText}</strong>
          </div>
        </div>
        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="sdNote">学习备注</label>
            <span class="field-counter" id="sdNoteCount">${s.note.length}/200</span>
          </div>
          <textarea class="field-box" id="sdNote" rows="3" maxlength="200">${esc(s.note)}</textarea>
        </div>
        <div class="form-footer">
          <button type="button" class="btn ${deleteArmed ? 'danger-solid' : 'danger-ghost'}" data-act="delete-session" data-id="${s.id}">${deleteArmed ? '确认删除？' : '删除记录'}</button>
          <div style="display:flex;gap:8px"><button type="button" class="btn ghost" data-act="back">取消</button><button type="submit" class="btn primary" style="height:32px;padding:0 16px">保存</button></div>
        </div>
      </form>
    </div>
  `;
}

/* ---------- Secondary Page 6: Settings (Preserves scrollTop) ---------- */
export function renderSettingsPage(state: BootstrapState, update: import('../ipc/updates').UpdateStatus = { phase: 'ready' }): string {
  const s = state.settings;
  const numericRows: Array<[keyof typeof s, string, string, string, number, number, number]> = [
    ['focusMin', '专注时长', `默认 25 分钟（支持 ${FOCUS_MIN_LIMIT}–${FOCUS_MAX_LIMIT} 分钟）`, '分', 5, FOCUS_MIN_LIMIT, FOCUS_MAX_LIMIT],
    ['shortBreakMin', '短休息时长', '默认 5 分钟', '分', 1, 1, 15],
    ['longBreakMin', '长休息时长', '默认 20 分钟', '分', 5, 10, 45],
    ['cyclesPerLong', '长休息周期', '完成指定番茄数进入长休', '轮', 1, 2, 8]
  ];

  return `
    <header class="subpage-header" data-drag-handle>
      <button class="back-btn" data-no-drag data-act="back">${SVG_BACK} 返回</button>
      <span class="subpage-title">设置</span>
      <div class="subpage-right"></div>
    </header>
    <div class="subpage-body">
      <div class="guide-entry-card">
        <div class="guide-entry-main">
          <span class="guide-entry-icon" aria-hidden="true">
            <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7"/><path d="M12.8 7.2l-1.5 4.1-4.1 1.5 1.5-4.1z"/></svg>
          </span>
          <div>
            <div class="guide-entry-title">番茄学习指南</div>
            <div class="guide-entry-desc">跟着练一遍，学会安排学习和休息时间</div>
          </div>
        </div>
        <button type="button" class="btn primary guide-entry-btn" data-act="start-tour">开始引导</button>
      </div>

      <div class="set-group">
        <div class="set-group-label">胶囊显示与定位</div>
        <div class="set-row">
          <div><div class="set-name">胶囊显示倒计时</div><div class="set-desc">关闭后仅显示当前任务，后台照常计时</div></div>
          <button class="toggle ${s.capsuleShowTime ? 'is-on' : ''}" data-act="toggle-set" data-key="capsuleShowTime" aria-label="胶囊显示倒计时"></button>
        </div>
        <div class="set-row">
          <div><div class="set-name">胶囊显示顶部进度条</div><div class="set-desc">关闭后隐藏顶部朱砂进度细线，完全无时间压迫感</div></div>
          <button class="toggle ${s.capsuleShowProgress ? 'is-on' : ''}" data-act="toggle-set" data-key="capsuleShowProgress" aria-label="胶囊显示顶部进度条"></button>
        </div>
        <div class="set-row">
          <div><div class="set-name">专注时自动收为胶囊</div><div class="set-desc">启动专注后自动切换为极简悬浮胶囊</div></div>
          <button class="toggle ${s.autoCapsule ? 'is-on' : ''}" data-act="toggle-set" data-key="autoCapsule" aria-label="专注时自动收为胶囊"></button>
        </div>
        <div class="set-row">
          <div><div class="set-name">暂停过长自动展开警示卡</div><div class="set-desc">停滞过长时轻敲三声并短暂展开提醒，12 秒后自动缩回</div></div>
          <button class="toggle ${s.pauseWarningCardEnabled ? 'is-on' : ''}" data-act="toggle-set" data-key="pauseWarningCardEnabled" aria-label="暂停过长自动展开警示卡"></button>
        </div>
        <div class="set-row">
          <div><div class="set-name">重置窗口记忆位置</div><div class="set-desc">归位至当前主屏安全工作区</div></div>
          <button class="btn subtle" style="height:26px;padding:0 10px;font-size:11.5px" data-act="reset-pos">归位</button>
        </div>
        <div class="set-row">
          <div>
            <div class="set-name">悬浮胶囊尺寸</div>
            <div class="set-desc" title="拖动胶囊四角可调整尺寸">${s.capsuleCustomSize ? '当前' : '默认'} ${getEffectiveCapsuleSize(s).width} × ${getEffectiveCapsuleSize(s).height}px · 拖动四角调节</div>
          </div>
          <button class="btn subtle" style="height:26px;padding:0 10px;font-size:11.5px" data-act="reset-capsule-size" ${s.capsuleCustomSize ? '' : 'disabled'}>恢复默认</button>
        </div>
      </div>

      <div class="set-group">
        <div class="set-group-label">完成提示音</div>
        <div class="set-row">
          <div><div class="set-name">提示音开关</div><div class="set-desc">专注结束展开休息时同步发声</div></div>
          <button class="toggle ${s.soundEnabled ? 'is-on' : ''}" data-act="toggle-set" data-key="soundEnabled" aria-label="提示音开关"></button>
        </div>
        <div class="set-row">
          <div><div class="set-name">音色方案</div><div class="set-desc">柔和声学合成，长期不疲劳</div></div>
          <div class="mini-seg">
            ${(
              [
                ['bell', '铜磬'],
                ['bamboo', '竹叩'],
                ['chord', '晴磬']
              ] as const
            )
              .map(
                ([k, l]) =>
                  `<button class="${s.soundProfile === k ? 'is-active' : ''}" data-act="set-sound-profile" data-val="${k}">${l}</button>`
              )
              .join('')}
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
        ${numericRows
          .map(
            ([k, n, d, u, st, mn, mx]) => `
          <div class="set-row">
            <div><div class="set-name">${n}</div><div class="set-desc">${d}</div></div>
            <div class="stepper">
              <button data-act="set-num" data-key="${String(k)}" data-delta="${-st}" data-min="${mn}" data-max="${mx}">−</button>
              <span>${String(s[k])}${u}</span>
              <button data-act="set-num" data-key="${String(k)}" data-delta="${st}" data-min="${mn}" data-max="${mx}">+</button>
            </div>
          </div>
        `
          )
          .join('')}
        <div class="set-row">
          <div><div class="set-name">专注结束自动进入休息</div><div class="set-desc">关闭后专注结束仅提示并回归就绪</div></div>
          <button class="toggle ${s.autoEnterBreak ? 'is-on' : ''}" data-act="toggle-set" data-key="autoEnterBreak" aria-label="自动进入休息"></button>
        </div>
        <div class="set-row">
          <div><div class="set-name">休息结束自动开始下一轮</div><div class="set-desc">自动收束为胶囊并启动下一个专注周期</div></div>
          <button class="toggle ${s.autoStartFocus ? 'is-on' : ''}" data-act="toggle-set" data-key="autoStartFocus" aria-label="自动开始下一轮"></button>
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

      <div class="set-group">
        <div class="set-group-label">系统与本地数据</div>
        <div class="set-row">
          <div><div class="set-name">开机自启动</div><div class="set-desc">登录 Windows 后自动在后台就绪</div></div>
          <button class="toggle ${s.autoStartOs ? 'is-on' : ''}" data-act="toggle-set" data-key="autoStartOs" aria-label="开机自启动"></button>
        </div>
        <div class="set-row">
          <div><div class="set-name">全局隐藏 / 唤回快捷键</div><div class="set-desc">当前生效：${esc(state.effectiveHotkey)}</div></div>
          <span class="set-desc" style="font-family:var(--font-mono)">${esc(state.effectiveHotkey)}</span>
        </div>
        <div class="set-row">
          <div><div class="set-name">本地数据与备份目录</div><div class="set-desc">SQLite 数据库、每日热备与日志均存本地</div></div>
          <button class="btn subtle" style="height:26px;padding:0 10px;font-size:11.5px" data-act="open-data-dir">打开目录</button>
        </div>
      </div>

      <footer class="brand-signature" aria-label="关于 Verin">
        <div class="brand-sig-top">
          <div class="brand-sig-lockup">
            <button type="button" class="brand-sig-badge" data-act="open-repository" aria-label="打开 Verin GitHub 仓库" title="打开 GitHub 仓库">${SVG_BRAND_MARK}</button>
            <div class="brand-sig-titles">
              <div class="brand-sig-name">Verin <span class="brand-sig-zh">· 墨刻时仪</span></div>
              <div class="brand-sig-tag">静刻时光，安顿专注</div>
            </div>
          </div>
          <span class="brand-sig-ver">v${esc(state.version)}</span>
        </div>
        <div class="update-row" aria-live="polite">
          ${update.phase === 'available' ? `
            <span class="set-desc">新版 v${esc(update.version)}</span>
            <button class="btn subtle" data-act="cancel-update">稍后</button>
            <button class="btn subtle" data-act="install-update">安装并重启</button>
          ` : `
            <span class="set-desc">${update.phase === 'current' ? '已是最新版本' :
              update.phase === 'failed' ? '更新失败，请重试' :
              update.phase === 'installing' ? '下载并验证安装包…' : '软件更新'}</span>
            <button class="btn subtle" data-act="check-update" ${update.phase === 'checking' || update.phase === 'installing' ? 'disabled' : ''}>${update.phase === 'checking' ? '检查中…' : update.phase === 'installing' ? '更新中…' : '检查更新'}</button>
          `}
        </div>
        <div class="brand-sig-vernier" aria-hidden="true">
          <i></i><i></i><i class="m"></i><i></i><i></i>
          <i class="v"></i>
          <i></i><i></i><i class="m"></i><i></i><i></i><i></i><i class="m"></i>
        </div>
        <div class="brand-sig-foot">Quiet time, held in order. · Local-first</div>
      </footer>
    </div>
  `;
}

/* ---------- Overlay Builders ---------- */
export function renderSwitcherDrawerHtml(state: BootstrapState): string {
  const list = openTasks(state);
  const curId = state.runtime.currentTaskId;
  return `
    <div class="drawer-head"><strong>选择当前专注任务</strong><button class="icon-btn" id="drawerCloseBtn" aria-label="关闭">${SVG_CLOSE}</button></div>
    <div class="drawer-list">
      ${list
        .map(
          (t) =>
            `<button class="drawer-item ${t.id === curId ? 'is-cur' : ''}" data-act="pick-current" data-id="${t.id}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.name)}</span>${t.id === curId ? '<span>✓</span>' : ''}</button>`
        )
        .join('')}
      <button class="drawer-item ${curId === null ? 'is-cur' : ''}" data-act="pick-current" data-id="0"><span style="color:var(--ink-muted)">自由专注（不绑定任务）</span>${curId === null ? '<span>✓</span>' : ''}</button>
    </div>
    <div class="drawer-foot">
      <button class="text-action" data-act="goto" data-view="tasks">全部任务 →</button>
      <div style="display:flex;gap:4px">
        ${curId ? `<button class="btn ghost" data-act="edit-task" data-id="${curId}">编辑当前</button>` : ''}
        <button class="btn ghost" id="drawerCancelBtn">关闭</button>
      </div>
    </div>
  `;
}

export function renderFinishModalHtml(
  elapsedMin: number,
  remainingMin: number,
  hasTask: boolean,
  segmentElapsedMin = elapsedMin,
  hasPriorSegment = false
): string {
  const lead = hasPriorSegment
    ? `本轮已累计专注 ${elapsedMin} 分钟（前序任务已分段记账，当前任务 ${segmentElapsedMin > 0 ? `${segmentElapsedMin} 分钟` : '不足 1 分钟'}，距完整周期还剩 ${remainingMin} 分钟）。`
    : `已有效专注 ${elapsedMin} 分钟（距完整周期还剩 ${remainingMin} 分钟）。`;
  const earlyDesc = hasPriorSegment
    ? segmentElapsedMin > 0
      ? `保留当前任务 ${segmentElapsedMin} 分钟专注记录`
      : '前序分段已保留，当前段不足 1 分钟不另记重复记录'
    : `保留真实 ${elapsedMin} 分钟专注记录`;
  return `
    <div class="modal-head"><h3>结束当前专注</h3><button class="icon-btn" id="modalCloseBtn" title="关闭 (Esc)" aria-label="关闭">${SVG_CLOSE}</button></div>
    <p>${lead}</p>
    <div class="choice-list">
      <button class="choice-btn" id="mOverlearn">
        <strong>继续复盘 ${remainingMin} 分钟至铃响（推荐）</strong>
        <span>${hasTask ? '任务标为完成 · ' : ''}铃响后自动展开进入休息并计完整 1 番茄</span>
      </button>
      <button class="choice-btn" id="mEarlyBreak">
        <strong>提前结束并展开短休息</strong>
        <span>${earlyDesc} · 完整番茄数与长休计数 +0</span>
      </button>
      <button class="choice-btn" id="mEarlyIdle">
        <strong>提前结束并返回主页</strong>
        <span>${earlyDesc} · 不进入休息</span>
      </button>
    </div>
  `;
}
