import { describe, expect, test } from 'vitest';
import { buildInfo } from './build-info';
import { clearDiagnostics, formatDiagnostics, getDiagnosticsSnapshot, logDiagnostic, statusLevel } from './diagnostics';

describe('diagnostics log', () => {
  test('keeps status notes and counts errors', () => {
    clearDiagnostics();
    logDiagnostic('Loaded the plan stored in this browser.', 'info');
    logDiagnostic('Exported JSON as ledgerline-sample.json.', 'info');
    logDiagnostic('Window error: boom', 'error');
    const snapshot = getDiagnosticsSnapshot();
    expect(snapshot.errorCount).toBe(1);
    expect(snapshot.entries.map((entry) => entry.level)).toEqual(['info', 'info', 'error']);
    const report = formatDiagnostics(snapshot);
    expect(report).toContain('Window error: boom');
    expect(report).toContain('Exported JSON as ledgerline-sample.json.');
    expect(report).toContain(`Version: ${buildInfo.version}`);
    expect(report).toContain('Errors: 1');
    expect(report).toContain('Storage available:');
    clearDiagnostics();
    expect(getDiagnosticsSnapshot().errorCount).toBe(0);
    expect(getDiagnosticsSnapshot().entries).toHaveLength(0);
  });

  test('treats failed saves and imports as errors', () => {
    expect(statusLevel('Could not save in this browser. The plan is still open in this tab.')).toBe('error');
    expect(statusLevel('Import failed. That file is not valid JSON.')).toBe('error');
    expect(statusLevel('Loaded the fictional Sentinel Mesa sample. It is stored only in this browser.')).toBe('info');
  });
});
