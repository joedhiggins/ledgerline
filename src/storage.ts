import { validateProgram } from './logic/validate';
import type { Program } from './types';

const STORAGE_KEY = 'ledgerline.program.v1';

export function loadStoredProgram(): Program | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return validateProgram(JSON.parse(raw));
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
  localStorage.removeItem(STORAGE_KEY);
}
