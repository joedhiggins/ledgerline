import { describe, expect, it } from 'vitest';
import { buildRows } from '../components/Gantt';
import { sampleProgram } from '../sample';
import { loadCollapsed, saveCollapsed, toggleCollapsed } from './collapse';
import { addDays } from './dates';
import { dragDayDelta } from './cycle';
import { analyzeImpact } from './impact';
import { shiftDeliverable } from './mutate';
import { findDeliverable } from './tree';

describe('collapsed projects stay reachable', () => {
  it('keeps the project row when its children are hidden, and the toggle expands it again', () => {
    const collapsed = toggleCollapsed({}, 'project-falcon-ridge');
    expect(collapsed['project-falcon-ridge']).toBe(true);
    const rows = buildRows(sampleProgram, collapsed, '');
    expect(rows.some((row) => row.kind === 'project' && row.project?.id === 'project-falcon-ridge')).toBe(true);
    expect(rows.some((row) => row.kind === 'task' && row.project?.id === 'project-falcon-ridge')).toBe(false);
    const expanded = toggleCollapsed(collapsed, 'project-falcon-ridge');
    expect(expanded['project-falcon-ridge']).toBe(false);
    const openRows = buildRows(sampleProgram, expanded, '');
    expect(openRows.some((row) => row.kind === 'task' && row.project?.id === 'project-falcon-ridge')).toBe(true);
  });
});

describe('collapse state storage', () => {
  it('round-trips through storage so a remount can restore it', () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
    };
    const collapsed = toggleCollapsed(toggleCollapsed({}, 'project-falcon-ridge'), 'to-1847');
    saveCollapsed(collapsed, storage);
    expect(loadCollapsed(storage)).toEqual({ 'project-falcon-ridge': true, 'to-1847': true });
    saveCollapsed(toggleCollapsed(collapsed, 'project-falcon-ridge'), storage);
    expect(loadCollapsed(storage)['project-falcon-ridge']).toBeUndefined();
  });
});

describe('deliverable drag', () => {
  it('uses the same dead zone as task bars, updates the date, and flags a date outside the period of performance', () => {
    expect(dragDayDelta(0, 6, 8)).toBe(0);
    const days = dragDayDelta(0, 14, 8);
    expect(days).toBe(1);
    const located = findDeliverable(sampleProgram, 'del-fr-report');
    expect(located).not.toBeNull();
    const nudged = shiftDeliverable(sampleProgram, 'del-fr-report', days);
    const moved = findDeliverable(nudged.program, 'del-fr-report');
    expect(moved?.deliverable.date).toBe(addDays(located!.deliverable.date, days));
    const outside = shiftDeliverable(sampleProgram, 'del-fr-report', 400);
    const report = analyzeImpact(
      sampleProgram,
      outside.program,
      outside.action,
      outside.directIds,
      outside.requestedStarts,
      outside.stable,
      outside.cycles,
    );
    expect(report.deliverableMoves.some((move) => move.id === 'del-fr-report')).toBe(true);
    expect(report.warnings.some((warning) => warning.kind === 'outside-pop' && warning.entity === 'deliverable' && warning.id === 'del-fr-report')).toBe(true);
  });
});
