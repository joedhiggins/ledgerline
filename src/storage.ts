import { estimateBytes, parseSnapshots, serializeHistory, type Snapshot } from './logic/snapshots';
import { validatePlanFile } from './logic/validate';
import type { Program } from './types';

const STORAGE_KEY = 'ledgerline.program.v1';
const SAVED_AT_KEY = 'ledgerline.savedAt.v1';

export function storageAvailable(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const key = 'ledgerline.storage-probe';
    localStorage.setItem(key, '1');
    const ok = localStorage.getItem(key) === '1';
    localStorage.removeItem(key);
    return ok;
  } catch {
    return false;
  }
}

export function readLastSavedAt(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(SAVED_AT_KEY);
  } catch {
    return null;
  }
}

export function markStoredSave(stamp: string): void {
  localStorage.setItem(SAVED_AT_KEY, stamp);
}

export function loadStoredProgram(): Program | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return validatePlanFile(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveStoredProgram(program: Program | null): void {
  if (!program) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(program));
}

export function clearStoredProgram(): void {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key?.startsWith(historyPrefix)) localStorage.removeItem(key);
  }
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(SAVED_AT_KEY);
}

const historyPrefix = 'ledgerline.snapshots.v1.';

export function loadSnapshots(planId: string): Snapshot[] {
  const raw = localStorage.getItem(historyPrefix + planId);
  return raw === null ? [] : parseSnapshots(JSON.parse(raw).snapshots);
}

export function saveSnapshots(planId: string, items: Snapshot[]) {
  if (items.length) localStorage.setItem(historyPrefix + planId, serializeHistory(items));
  else localStorage.removeItem(historyPrefix + planId);
}

export function ledgerlineBytes() {
  let bytes = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith('ledgerline.')) bytes += estimateBytes(key + (localStorage.getItem(key) ?? ''));
  }
  return bytes;
}
