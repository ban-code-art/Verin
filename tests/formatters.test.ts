import { describe, expect, it } from 'vitest';
import {
  dayLabel,
  esc,
  fmtClock,
  fmtDur,
  fmtSessionDur,
  fmtShortChartDur,
  fmtTimeRange
} from '../src/utils/format';

describe('formatters & escaping', () => {
  it('formats countdown clocks with ceiling rounding to match Pomodoro display', () => {
    expect(fmtClock(0)).toBe('00:00');
    expect(fmtClock(0.2)).toBe('00:01');
    expect(fmtClock(59.9)).toBe('01:00');
    expect(fmtClock(1500)).toBe('25:00');
    expect(fmtClock(-5)).toBe('00:00');
  });

  it('formats durations into concise minutes/hours strings', () => {
    expect(fmtDur(0)).toBe('0m');
    expect(fmtDur(15)).toBe('<1m');
    expect(fmtDur(1500)).toBe('25m');
    expect(fmtDur(3600)).toBe('1h');
    expect(fmtDur(5400)).toBe('1h 30m');
  });

  it('formats short session durations accurately in seconds without inflating to 1m', () => {
    expect(fmtSessionDur(0)).toBe('0秒');
    expect(fmtSessionDur(5)).toBe('5秒');
    expect(fmtSessionDur(59)).toBe('59秒');
    expect(fmtSessionDur(60)).toBe('1m');
    expect(fmtSessionDur(5400)).toBe('1h 30m');
  });

  it('formats compact chart duration labels cleanly', () => {
    expect(fmtShortChartDur(0)).toBe('');
    expect(fmtShortChartDur(20)).toBe('<1m');
    expect(fmtShortChartDur(2700)).toBe('45m');
    expect(fmtShortChartDur(3600)).toBe('1h');
    expect(fmtShortChartDur(5400)).toBe('1.5h');
  });

  it('formats same-day and cross-midnight session time ranges', () => {
    const startSame = new Date(2026, 11, 29, 9, 10, 0).getTime();
    const endSame = new Date(2026, 11, 29, 9, 35, 0).getTime();
    expect(fmtTimeRange(startSame, endSame)).toBe('09:10–09:35');

    const startPrev = new Date(2026, 11, 28, 23, 50, 0).getTime();
    const endNext = new Date(2026, 11, 29, 0, 15, 0).getTime();
    expect(fmtTimeRange(startPrev, endNext)).toBe('前日 23:50–00:15');
  });

  it('labels today, yesterday, cross-month, and cross-year statDays accurately', () => {
    const ref = new Date(2026, 11, 28, 14, 0, 0);
    expect(dayLabel(20261228, ref)).toBe('今天');
    expect(dayLabel(20261227, ref)).toBe('昨天');
    expect(dayLabel(20261220, ref)).toBe('12月20日');
    expect(dayLabel(20251228, ref)).toBe('2025年12月28日');

    const decFirst = new Date(2026, 11, 1, 0, 5, 0);
    expect(dayLabel(20261130, decFirst)).toBe('昨天');
  });

  it('escapes HTML special characters safely', () => {
    expect(esc('<script>"a" & \'b\'</script>')).toBe(
      '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;'
    );
  });
});
