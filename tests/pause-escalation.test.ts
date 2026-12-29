import { describe, expect, it } from 'vitest';
import { computePauseEscalation, PauseAlertScheduler } from '../src/pause/escalation';

describe('pause escalation thresholds and visceral copy', () => {
  it('adapts stage 3 and stage 4 dynamically to remaining work time (25m target, 11m remaining)', () => {
    const targetSec = 25 * 60;
    const confirmedSec = 14 * 60; // 11m (660s) remaining

    const s1 = computePauseEscalation(90, targetSec, confirmedSec, '阅读 langchain 笔记');
    expect(s1.stage).toBe(1);
    expect(s1.stage1MaxSec).toBe(180);
    expect(s1.stage3TriggerSec).toBe(330); // half of 660s = 5.5m
    expect(s1.stage4TriggerSec).toBe(660); // full remaining 11m
    expect(s1.progress01).toBeGreaterThan(0);
    expect(s1.progress01).toBeLessThan(0.2);

    const s2 = computePauseEscalation(210, targetSec, confirmedSec, '阅读 langchain 笔记');
    expect(s2.stage).toBe(2);
    expect(s2.marqueeCopy).toContain('思路正在冷却');

    const s3 = computePauseEscalation(360, targetSec, confirmedSec, '阅读 langchain 笔记');
    expect(s3.stage).toBe(3);
    expect(s3.cardTitle).toContain('停滞了 6 分钟');
    expect(s3.cardSub).toContain('只剩 11 分钟');

    const s4 = computePauseEscalation(49 * 60 + 53, targetSec, confirmedSec, '阅读 langchain 笔记');
    expect(s4.stage).toBe(4);
    expect(s4.progress01).toBe(1);
    expect(s4.lostPomos).toBe(2);
    expect(s4.cardTitle).toContain('2 个完整番茄钟');
  });

  it('scales stage 1 buffer up to 5 minutes for long focus rounds (60m)', () => {
    const s = computePauseEscalation(260, 60 * 60, 10 * 60, '写论文');
    expect(s.stage1MaxSec).toBe(300);
    expect(s.stage).toBe(1);
    expect(s.stage3TriggerSec).toBe(480);
    expect(s.stage4TriggerSec).toBe(1200);
  });

  it('triggers alerts on stage 3, stage 4, and every +10m while respecting silent watermark', () => {
    const sched = new PauseAlertScheduler();
    expect(sched.shouldTrigger(1, 60)).toBe(false);
    expect(sched.shouldTrigger(2, 240)).toBe(false);

    // Entering stage 3 fires once
    expect(sched.shouldTrigger(3, 340)).toBe(true);
    sched.markAlerted(3, 340);
    expect(sched.shouldTrigger(3, 400)).toBe(false);

    // Entering stage 4 fires once
    expect(sched.shouldTrigger(4, 700)).toBe(true);
    sched.markAlerted(4, 700);
    expect(sched.shouldTrigger(4, 1200)).toBe(false);

    // Sustained pause +10m fires again
    expect(sched.shouldTrigger(4, 1300)).toBe(true);
    sched.markAlerted(4, 1300);
    expect(sched.shouldTrigger(4, 1400)).toBe(false);

    // Silent watermark suppresses immediate alert until next threshold or +10m
    sched.syncSilentWatermark(3, 400);
    expect(sched.shouldTrigger(3, 420)).toBe(false);
    expect(sched.shouldTrigger(4, 700)).toBe(true);
  });
});
