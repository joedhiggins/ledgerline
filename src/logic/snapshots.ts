import { isIsoDate } from './dates';
import type { Program } from '../types';
import { stripPlanEnvelope } from './draft';
import { uid } from './format';
import { validateProgram } from './validate';

export interface Snapshot {
  id: string;
  name: string;
  timestamp: string;
  note?: string;
  plan: Program;
}

export function createSnapshot(plan: Program, name: string, note = '', timestamp = new Date().toISOString(), id = uid('snapshot')): Snapshot {
  if (!name.trim()) throw new Error('A snapshot name is required.');
  return { id, name: name.trim(), timestamp, note: note.trim() || undefined, plan: stripPlanEnvelope(plan) };
}

export function newestFirst(items: Snapshot[]) {
  return [...items].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export function pruneSnapshots(items: Snapshot[], keep: number | Date) {
  const sorted = newestFirst(items);
  return keep instanceof Date
    ? sorted.filter(item => Date.parse(item.timestamp) >= keep.getTime())
    : sorted.slice(0, Math.max(0, keep));
}

export function mergeSnapshots(existing: Snapshot[], incoming: Snapshot[]) {
  const unique = new Map<string, Snapshot>();
  for (const item of [...existing, ...incoming]) {
    if (!unique.has(item.id)) unique.set(item.id, item);
  }
  return newestFirst([...unique.values()]);
}

export function serializeHistory(snapshots: Snapshot[]) {
  return JSON.stringify({ snapshots });
}

export function estimateBytes(value: string) {
  return value.length * 2;
}

export function parseSnapshots(value: unknown): Snapshot[] {
  if (!Array.isArray(value)) throw new Error('Expected a snapshots array.');
  return mergeSnapshots([], value.map((item, index) => {
    const { name, id, timestamp, note, plan } = item ?? {};
    if (typeof name !== 'string' || !name.trim() ||
        (id !== undefined && (typeof id !== 'string' || !id.trim())) ||
        (note !== undefined && typeof note !== 'string') ||
        typeof timestamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp) ||
        !Number.isFinite(Date.parse(timestamp)) || !isIsoDate(timestamp.slice(0, 10)) ||
        plan?.snapshots !== undefined) {
      throw new Error(`Invalid snapshot at position ${index + 1}.`);
    }
    return createSnapshot(validateProgram(plan), name, note, timestamp, id);
  }));
}
