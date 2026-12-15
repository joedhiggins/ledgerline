import { buildInfo } from './build-info';
import { readLastSavedAt, storageAvailable } from './storage';

export type DiagnosticLevel = 'info' | 'error';

export interface DiagnosticEntry {
  at: string;
  level: DiagnosticLevel;
  message: string;
}

export interface DiagnosticSnapshot {
  entries: readonly DiagnosticEntry[];
  errorCount: number;
}

const LIMIT = 200;
const listeners = new Set<() => void>();

let errorCount = 0;
let snapshot: DiagnosticSnapshot = { entries: [], errorCount: 0 };
let installed = false;

function publish(entry: DiagnosticEntry | null, nextErrorCount = errorCount): void {
  const entries = entry ? [...snapshot.entries, entry].slice(-LIMIT) : [];
  errorCount = nextErrorCount;
  snapshot = { entries, errorCount };
  for (const listener of listeners) listener();
}

export function clipDiagnostic(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Unknown error';
  return clean.length > 2000 ? `${clean.slice(0, 2000)}...` : clean;
}

export function logDiagnostic(message: string, level: DiagnosticLevel = 'info'): void {
  const entry: DiagnosticEntry = {
    at: new Date().toISOString(),
    level,
    message: clipDiagnostic(message),
  };
  if (level === 'error') errorCount += 1;
  publish(entry);
}

export function clearDiagnostics(): void {
  publish(null, 0);
}

export function statusLevel(message: string): DiagnosticLevel {
  return /could not|failed/i.test(message) ? 'error' : 'info';
}

export function getDiagnosticsSnapshot(): DiagnosticSnapshot {
  return snapshot;
}

export function subscribeDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function formatDiagnostics(current: DiagnosticSnapshot = snapshot): string {
  const saved = readLastSavedAt();
  const lines = [
    'Ledgerline diagnostics',
    `Version: ${buildInfo.version}`,
    `Commit: ${buildInfo.commit}`,
    `Bundle: ${buildInfo.offline ? 'offline' : 'pages'}`,
    `Storage available: ${storageAvailable() ? 'yes' : 'no'}`,
    `Last save: ${saved ?? 'none'}`,
    `Errors: ${current.errorCount}`,
    '',
    'Log:',
    ...current.entries.map((entry) => `${entry.at} ${entry.level} ${entry.message}`),
  ];
  return lines.join('\n');
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const stack = (error.stack ?? '').split('\n').slice(0, 4).join(' | ');
    return stack ? `${error.name}: ${error.message} | ${stack}` : `${error.name}: ${error.message}`;
  }
  return String(error);
}

export function installDiagnostics(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target !== document.body && target !== document.documentElement) {
        const source = target instanceof HTMLScriptElement ? target.src : target instanceof HTMLLinkElement ? target.href : target.tagName;
        if (source) logDiagnostic(`Resource failed to load: ${source}`, 'error');
        return;
      }
      const where = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : '';
      logDiagnostic(`Window error: ${event.message || errorText(event.error)}${where}`, 'error');
    },
    true,
  );
  window.addEventListener('unhandledrejection', (event) => {
    logDiagnostic(`Unhandled rejection: ${errorText(event.reason)}`, 'error');
  });
  window.addEventListener('securitypolicyviolation', (event) => {
    const target = event.blockedURI ? ` ${event.blockedURI}` : '';
    logDiagnostic(`Content security policy blocked ${event.violatedDirective}${target}`, 'error');
  });
}
