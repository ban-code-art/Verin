export const FOCUS_MIN_LIMIT = 25;
export const FOCUS_MAX_LIMIT = 90;
export const CIRCLE_R = 101;
export const CIRCLE_CIRC = 2 * Math.PI * CIRCLE_R;

export function clampFocusMin(m: number): number {
  const n = Math.round(Number(m) || FOCUS_MIN_LIMIT);
  return Math.max(FOCUS_MIN_LIMIT, Math.min(FOCUS_MAX_LIMIT, n));
}

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export const mapRange = (v: number, a: number, b: number): number =>
  clamp01((v - a) / (b - a));

export const easeOutCubic = (t: number): number =>
  1 - Math.pow(1 - clamp01(t), 3);

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

const ESC_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ESC_MAP[m] ?? m);
}

export function pad2(n: number): string {
  return String(Math.floor(Math.max(0, n))).padStart(2, '0');
}

export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${pad2(s / 60)}:${pad2(s % 60)}`;
}

export function fmtDur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s === 0) return '0m';
  if (s < 60) return '<1m';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export function fmtSessionDur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s === 0) return '0秒';
  if (s < 60) return `${s}秒`;
  return fmtDur(s);
}

export function fmtShortChartDur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s === 0) return '';
  if (s < 60) return '<1m';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (r === 0) return `${h}h`;
  return `${(m / 60).toFixed(1)}h`;
}

export function fmtHmFromMs(epochMs: number): string {
  const d = new Date(epochMs);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtTimeRange(startedAtMs: number, endedAtMs: number): string {
  const sDay = dateToStatDay(new Date(startedAtMs));
  const eDay = dateToStatDay(new Date(endedAtMs));
  if (sDay !== eDay) {
    return `前日 ${fmtHmFromMs(startedAtMs)}–${fmtHmFromMs(endedAtMs)}`;
  }
  return `${fmtHmFromMs(startedAtMs)}–${fmtHmFromMs(endedAtMs)}`;
}

export function dateToStatDay(d: Date): number {
  return Number(`${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`);
}

export function toLocalDateInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function toLocalTimeInputValue(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function dayLabel(statDay: number, now: Date = new Date()): string {
  const today = dateToStatDay(now);
  const y = new Date(now.getTime());
  y.setDate(y.getDate() - 1);
  const yesterday = dateToStatDay(y);
  if (statDay === today) return '今天';
  if (statDay === yesterday) return '昨天';
  const s = String(statDay);
  if (s.length !== 8) return s;
  const year = Number(s.slice(0, 4));
  const month = Number(s.slice(4, 6));
  const day = Number(s.slice(6, 8));
  return year !== now.getFullYear() ? `${year}年${month}月${day}日` : `${month}月${day}日`;
}

export const SVG_BACK =
  '<svg viewBox="0 0 20 20"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg>';
export const SVG_CLOSE =
  '<svg viewBox="0 0 20 20"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>';
export const SVG_POMO =
  '<svg class="pomo-seal" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.8" width="11.6" height="10" rx="3.2" fill="currentColor" stroke="none" opacity="0.9"/><path d="M8 1.5v2.4M5.8 2.8c1 .6 3.4.6 4.4 0" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>';
export const SVG_BRAND_MARK =
  '<svg class="brand-mark-svg" viewBox="0 0 256 256" aria-hidden="true"><path d="M 60.96 65.06 L 104.66 178.96 A 25 25 0 0 0 151.34 178.96 L 160.66 154.69" fill="none" stroke="currentColor" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/><line x1="179.29" y1="106.14" x2="195.06" y2="65.06" stroke="var(--vermilion)" stroke-width="36" stroke-linecap="round"/></svg>';
