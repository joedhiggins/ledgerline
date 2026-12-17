import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { validateProgram } from './validate';
import { autoHours, dragDayDelta, inferCycle, resolveCycle, timelineContentX } from './cycle';

describe('inferCycle', () => {
  it('maps the name keywords Joseph specified', () => {
    expect(inferCycle('FR-1 planning')).toBe('planning');
    expect(inferCycle('EED')).toBe('planning');
    expect(inferCycle('Readiness review')).toBe('planning');
    expect(inferCycle('HL test plan development')).toBe('planning');
    expect(inferCycle('FR-1 report writing')).toBe('reporting');
    expect(inferCycle('Status brief')).toBe('reporting');
    expect(inferCycle('FR-1 test execution')).toBe('execution');
    expect(inferCycle('KB test event')).toBe('execution');
    expect(inferCycle('FR-1 data reduction')).toBe('other');
  });

  it('lets the rightmost keyword win when a name mixes cycles', () => {
    expect(inferCycle('FR-1 test readiness review')).toBe('planning');
    expect(inferCycle('FR-1 test report')).toBe('reporting');
  });
});

describe('autoHours', () => {
  it('counts Thanksgiving as a full execution weekday', () => {
    const result = autoHours('2026-11-26', 3, 'execution');
    expect(result).toMatchObject({ hours: 28, holidays: 1, weekdays: 2, weekendDays: 1 });
    expect(result.hint).toContain('1 holiday counted: Thanksgiving Day.');
  });

  it.each(['planning', 'reporting', 'other'] as const)('skips Thanksgiving for %s', cycle => {
    const result = autoHours('2026-11-25', 3, cycle);
    expect(result).toMatchObject({ hours: 16, holidays: 1, weekdays: 3 });
    expect(result.hint).toContain('1 holiday skipped: Thanksgiving Day.');
  });

  it('skips both observed holidays across the year boundary', () => {
    const result = autoHours('2021-12-24', 11, 'planning');
    expect(result).toMatchObject({ hours: 40, holidays: 2 });
    expect(result.hint).toContain("2 holidays skipped: Christmas Day, New Year's Day.");
  });

  it('counts weekdays at 8h, and execution weekends at 8h plus weekdays at 10h', () => {
    const planning = autoHours('2026-10-19', 5, 'planning');
    expect(planning.hours).toBe(40);
    expect(planning.hint).toContain('5 weekdays × 8h');
    const week = autoHours('2026-10-19', 7, 'reporting');
    expect(week.weekdays).toBe(5);
    expect(week.weekendDays).toBe(2);
    expect(week.hours).toBe(40);
    const execution = autoHours('2026-10-19', 7, 'execution');
    expect(execution.hours).toBe(66);
    expect(execution.hint).toContain('5 weekdays × 10h + 2 weekend days × 8h = 66h');
  });
});

describe('dragDayDelta', () => {
  it('ignores a small horizontal move and does not treat scroll as part of the pointer', () => {
    expect(dragDayDelta(100, 100, 8)).toBe(0);
    expect(dragDayDelta(100, 106, 8)).toBe(0);
    expect(dragDayDelta(100, 114, 8)).toBe(1);
    expect(dragDayDelta(100, 86, 8)).toBe(-1);
    const origin = timelineContentX(400, 100, 20);
    const scrolled = timelineContentX(400, 100, 20 + 16);
    expect(dragDayDelta(origin, scrolled, 8)).toBe(1);
  });
});

describe('cycle on imported plans', () => {
  it('keeps an explicit cycle and leaves a missing one to be inferred', () => {
    const program = structuredClone(sampleProgram);
    for (const taskOrder of program.taskOrders) {
      for (const project of taskOrder.projects) {
        for (const task of project.tasks) expect(task.cycle).toBe(inferCycle(task.name));
      }
    }
    const task = program.taskOrders[0]!.projects[0]!.tasks[0]!;
    expect(task.cycle).toBe(inferCycle(task.name));
    delete task.cycle;
    const parsed = validateProgram(program);
    const imported = parsed.taskOrders[0]!.projects[0]!.tasks[0]!;
    expect(imported.cycle).toBeUndefined();
    expect(resolveCycle(imported)).toBe(inferCycle(imported.name));
  });

  it('rejects an unknown cycle', () => {
    const program = structuredClone(sampleProgram);
    (program.taskOrders[0]!.projects[0]!.tasks[0] as { cycle: string }).cycle = 'flight';
    expect(() => validateProgram(program)).toThrow(/cycle/);
  });
});
