export type PauseStage = 1 | 2 | 3 | 4;

export interface PauseEscalationState {
  stage: PauseStage;
  progress01: number;
  stage1MaxSec: number;
  stage3TriggerSec: number;
  stage4TriggerSec: number;
  pausedMin: number;
  remainingMin: number;
  lostPomos: number;
  stageLabel: string;
  marqueeCopy: string;
  cardTitle: string;
  cardSub: string;
}

/**
 * Computes the 4-stage restrained pause escalation state dynamically from
 * task-level cumulative paused seconds, session target, and remaining focus time.
 */
export function computePauseEscalation(
  taskPausedSec: number,
  targetSec: number,
  confirmedSec: number,
  taskName: string | null
): PauseEscalationState {
  const safePaused = Math.max(0, taskPausedSec);
  const safeTarget = Math.max(300, targetSec);
  const remainingSec = Math.max(60, safeTarget - Math.max(0, confirmedSec));

  // Dynamic thresholds tailored to real task duration & remaining time
  const stage1MaxSec = Math.min(300, Math.max(180, Math.round(safeTarget * 0.12)));
  const stage3TriggerSec = Math.max(
    stage1MaxSec + 60,
    Math.min(480, Math.round(remainingSec * 0.5))
  );
  const stage4TriggerSec = Math.max(
    stage3TriggerSec + 120,
    Math.min(1200, Math.round(remainingSec))
  );

  let stage: PauseStage = 1;
  if (safePaused >= stage4TriggerSec) {
    stage = 4;
  } else if (safePaused >= stage3TriggerSec) {
    stage = 3;
  } else if (safePaused >= stage1MaxSec) {
    stage = 2;
  }

  const progress01 = Math.max(0, Math.min(1, safePaused / Math.max(1, stage4TriggerSec)));
  const pausedMin = Math.max(1, Math.floor(safePaused / 60));
  const remainingMin = Math.max(1, Math.ceil(remainingSec / 60));
  const lostPomos = Math.max(1, Math.round(safePaused / Math.max(900, safeTarget)));
  const displayTask = taskName ? `「${taskName}」` : '当前专注';

  let stageLabel = '轻停 · 缓冲期';
  let marqueeCopy = taskName ? `已停滞 · ${taskName}` : '已停滞 · 自由专注';
  let cardTitle = `你已经停滞了 ${pausedMin} 分钟。`;
  let cardSub = `${displayTask}原本只剩 ${remainingMin} 分钟即可收尾。`;

  if (stage === 2) {
    stageLabel = '轻警 · 思路冷却';
    marqueeCopy = `已停滞 ${pausedMin} 分钟，思路正在冷却 · 本轮还剩 ${remainingMin} 分钟即可收尾`;
  } else if (stage === 3) {
    stageLabel = '停滞警示 · 第 3 档';
    marqueeCopy = `已停滞 ${pausedMin} 分钟，这本来够你攻克半个核心知识点 · 还剩 ${remainingMin} 分钟收尾`;
    cardTitle = `你已经停滞了 ${pausedMin} 分钟，这本来够你攻克半个核心知识点。`;
    cardSub = `${displayTask}原本只剩 ${remainingMin} 分钟就能圆满划掉。`;
  } else if (stage === 4) {
    stageLabel = '深度失焦 · 第 4 档';
    if (safePaused >= safeTarget * 1.6) {
      marqueeCopy = `已经停滞 ${pausedMin} 分钟——相当于整整丢掉了 ${lostPomos} 个完整番茄钟！`;
      cardTitle = `已经停滞 ${pausedMin} 分钟——相当于整整丢掉了 ${lostPomos} 个完整番茄钟。`;
    } else if (safePaused >= safeTarget) {
      marqueeCopy = `已经停滞 ${pausedMin} 分钟——这足够完整做完一整个番茄钟了！`;
      cardTitle = `已经停滞 ${pausedMin} 分钟——这足够完整做完一整个番茄钟了。`;
    } else {
      marqueeCopy = `已经停滞 ${pausedMin} 分钟——停滞时间已超过原本剩下的 ${remainingMin} 分钟！`;
      cardTitle = `已经停滞 ${pausedMin} 分钟——停滞时间已经超过了原本剩下的 ${remainingMin} 分钟。`;
    }
    cardSub = `原本只需要再坚持 ${remainingMin} 分钟，${displayTask}这一轮就能收尾。`;
  }

  return {
    stage,
    progress01,
    stage1MaxSec,
    stage3TriggerSec,
    stage4TriggerSec,
    pausedMin,
    remainingMin,
    lostPomos,
    stageLabel,
    marqueeCopy,
    cardTitle,
    cardSub
  };
}

/**
 * Governs the restrained cadence for expanding the Pause Warning Card + 3-knock chime:
 * - Triggers once upon crossing into Stage 3
 * - Triggers once upon crossing into Stage 4
 * - Triggers every +10 minutes (600s) of sustained pause thereafter
 */
export class PauseAlertScheduler {
  private lastAlertedStage: PauseStage | 0 = 0;
  private lastAlertPausedSec = 0;
  private readonly repeatIntervalSec = 600;

  public reset(): void {
    this.lastAlertedStage = 0;
    this.lastAlertPausedSec = 0;
  }

  /**
   * Aligns watermark to current pause progress without triggering an immediate chime
   * (used on cold startup in PAUSED state or after long OS sleep suppression).
   */
  public syncSilentWatermark(stage: PauseStage, taskPausedSec: number): void {
    this.lastAlertedStage = stage >= 3 ? stage : 0;
    this.lastAlertPausedSec = Math.max(0, taskPausedSec);
  }

  public shouldTrigger(stage: PauseStage, taskPausedSec: number): boolean {
    if (stage < 3) return false;
    if (stage > this.lastAlertedStage) return true;
    return taskPausedSec - this.lastAlertPausedSec >= this.repeatIntervalSec;
  }

  public markAlerted(stage: PauseStage, taskPausedSec: number): void {
    this.lastAlertedStage = stage;
    this.lastAlertPausedSec = Math.max(0, taskPausedSec);
  }
}
