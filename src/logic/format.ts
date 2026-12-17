export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function roundHours(n: number): number {
  return Math.round(n * 10) / 10;
}

export function formatHours(n: number): string {
  const rounded = roundHours(n);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatPercent(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n)}%`;
}

export function suggestCode(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PRJ';
  if (parts.length === 1) return parts[0]!.slice(0, 4).toUpperCase();
  return parts
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 6)
    .toUpperCase();
}

export function slugFile(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'plan';
}

export function uid(prefix: string): string {
  const rand =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export function hourVariance(planned: number, limit: number, kind: 'funding' | 'ceiling'): string {
  const difference = roundHours(planned - limit);
  if (!difference) return `At ${kind} (0 h)`;
  return `${difference > 0 ? 'Over' : 'Under'} ${kind} by ${formatHours(Math.abs(difference))} h`;
}
