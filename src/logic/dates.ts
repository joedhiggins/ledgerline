const MS_DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function formatIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayIso(): string {
  const now = new Date();
  return formatIso(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
}

export function addDays(iso: string, days: number): string {
  const dt = parseIso(iso);
  dt.setDate(dt.getDate() + days);
  return formatIso(dt);
}

export function diffDays(from: string, to: string): number {
  return Math.round((parseIso(to).getTime() - parseIso(from).getTime()) / MS_DAY);
}

export function taskEnd(start: string, durationDays: number): string {
  const span = Math.max(1, Math.round(durationDays));
  return addDays(start, span - 1);
}

/** Monday of the week that contains `iso`. */
export function startOfWeek(iso: string): string {
  const day = parseIso(iso).getDay();
  const delta = day === 0 ? -6 : 1 - day;
  return addDays(iso, delta);
}

export function isWeekend(iso: string): boolean {
  const day = parseIso(iso).getDay();
  return day === 0 || day === 6;
}

export function eachDate(start: string, end: string): string[] {
  if (end < start) return [];
  const out: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

export function weeksSpanning(start: string, end: string): string[] {
  const first = startOfWeek(start);
  const last = startOfWeek(end);
  const out: string[] = [];
  let cursor = first;
  while (cursor <= last) {
    out.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return out;
}

export function formatShort(iso: string): string {
  const dt = parseIso(iso);
  return `${dt.getDate()} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
}

export function formatDayMonth(iso: string): string {
  const dt = parseIso(iso);
  return `${dt.getDate()} ${MONTHS[dt.getMonth()]}`;
}

export function formatMonth(iso: string): string {
  const dt = parseIso(iso);
  return `${MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
}

export function formatDelta(days: number): string {
  const sign = days > 0 ? '+' : '';
  const unit = Math.abs(days) === 1 ? 'day' : 'days';
  return `${sign}${days} ${unit}`;
}

export function minIso(dates: string[]): string | null {
  if (dates.length === 0) return null;
  return dates.reduce((a, b) => (a < b ? a : b));
}

export function maxIso(dates: string[]): string | null {
  if (dates.length === 0) return null;
  return dates.reduce((a, b) => (a > b ? a : b));
}
