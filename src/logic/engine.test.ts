import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { peopleLoadCsv } from './csv';
import { analyzeImpact } from './impact';
import { isOverAllocated, personWeekLoads, timelineWeeks } from './load';
import { addProject, shiftProject, shiftTasks, updateTask } from './mutate';
import { findCycles, relaxSchedule } from './schedule';
import { instantiateTemplate } from './template';
import { findTask } from './tree';
import { validateProgram } from './validate';
import type { Task } from '../types';

function report(before: typeof sampleProgram, mutation: ReturnType<typeof shiftTasks>) {
  return analyzeImpact(
    before,
    mutation.program,
    mutation.action,
    mutation.directIds,
    mutation.requestedStarts,
    mutation.stable,
    mutation.cycles,
  );
}

function weekHours(program: typeof sampleProgram, personId: string, week: string): number {
  const loads = personWeekLoads(program, timelineWeeks(program));
  return loads.get(personId)?.get(week)?.hours ?? 0;
}

describe('sample program', () => {
  it('validates and round-trips through JSON', () => {
    const parsed = validateProgram(JSON.parse(JSON.stringify(sampleProgram)));
    expect(parsed).toEqual(sampleProgram);
    const again = validateProgram(JSON.parse(JSON.stringify(parsed)));
    expect(again).toEqual(parsed);
  });

  it('migrates schema version 1 through notes, rules, and drafts', () => {
    const { rules: _rules, ...legacy } = sampleProgram;
    const migrated = validateProgram({ ...legacy, schemaVersion: 1 });
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.rules).toEqual([]);
    expect(migrated.drafts).toBeUndefined();
    expect(migrated.people).toEqual(sampleProgram.people);
    expect(() => validateProgram({ ...sampleProgram, schemaVersion: 3 })).toThrow(/schemaVersion/);
    expect(() => validateProgram({ ...legacy, schemaVersion: 1, drafts: [] })).toThrow(/schemaVersion 2/);
  });

  it('starts with people over 100 percent', () => {
    expect(weekHours(sampleProgram, 'person-rivera', '2026-11-09')).toBeCloseTo(60, 1);
    expect(isOverAllocated(weekHours(sampleProgram, 'person-rivera', '2026-11-09'), 40)).toBe(true);
    expect(weekHours(sampleProgram, 'person-chen', '2026-11-23')).toBeGreaterThan(70);
    expect(weekHours(sampleProgram, 'person-brooks', '2026-11-02')).toBeGreaterThan(20);
  });

  it('exports a people-load CSV with an over-allocated row', () => {
    const csv = peopleLoadCsv(sampleProgram);
    expect(csv.split('\n')[0]).toBe(
      'Person,Labor category,Week starting,Allocated hours,Capacity hours,Percent of capacity,Over allocated',
    );
    expect(csv).toContain('A. Rivera');
    expect(csv).toContain('yes');
  });
});

describe('schedule ripple', () => {
  it('pushes the Kestrel Bay chain when Falcon Ridge execution moves', () => {
    const mutation = shiftTasks(sampleProgram, ['task-fr-exec'], 14);
    const moved = report(sampleProgram, mutation);
    const byId = Object.fromEntries(moved.moves.map((move) => [move.taskId, move]));
    expect(byId['task-fr-exec']?.to).toBe('2026-11-19');
    expect(byId['task-fr-exec']?.direct).toBe(true);
    expect(byId['task-fr-data']?.to).toBe('2026-11-29');
    expect(byId['task-fr-data']?.direct).toBe(false);
    expect(byId['task-fr-report']?.direct).toBe(false);
    expect(byId['task-kb-exec']?.to).toBe('2026-11-29');
    expect(byId['task-kb-exec']?.direct).toBe(false);
    expect(byId['task-kb-data']?.direct).toBe(false);
    expect(byId['task-kb-report']).toBeUndefined();
    expect(byId['task-fr2-plan']).toBeUndefined();
    expect(moved.deliverableMoves.some((item) => item.id === 'del-fr-report')).toBe(true);
  });

  it('does not pull a slack successor earlier', () => {
    const mutation = shiftTasks(sampleProgram, ['task-fr-report'], -5);
    const fr2 = findTask(mutation.program, 'task-fr2-plan');
    expect(fr2?.task.start).toBe('2027-01-04');
  });

  it('flags period-of-performance and staffing conflicts when Harbor Line slips', () => {
    const mutation = shiftProject(sampleProgram, 'project-harbor-line', 21);
    const impact = report(sampleProgram, mutation);
    expect(mutation.action).toContain('Harbor Line');
    expect(impact.moves.filter((move) => move.direct).length).toBe(6);
    const pack = impact.warnings.find(
      (warning) => warning.kind === 'outside-pop' && warning.entity === 'task' && warning.id === 'task-hl-pack',
    );
    expect(pack?.kind).toBe('outside-pop');
    if (pack?.kind === 'outside-pop') {
      expect(pack.date > '2027-04-30').toBe(true);
      expect(pack.introduced).toBe(true);
    }
    const packageDel = impact.warnings.find(
      (warning) => warning.kind === 'outside-pop' && warning.id === 'del-hl-package',
    );
    expect(packageDel).toBeTruthy();
    const nguyen = impact.warnings.filter(
      (warning) => warning.kind === 'over-allocation' && warning.personId === 'person-nguyen',
    );
    expect(nguyen.length).toBeGreaterThan(0);
    expect(nguyen.some((warning) => warning.kind === 'over-allocation' && warning.introduced)).toBe(true);
  });

  it('warns when added work crosses a ceiling', () => {
    const template = sampleProgram.templates.find((item) => item.id === 'template-standard-test');
    expect(template).toBeTruthy();
    const mutation = addProject(sampleProgram, {
      taskOrderId: 'to-1847',
      name: 'Project Dry Wash',
      code: 'DW',
      summary: 'Extra event.',
      popStart: '2026-10-01',
      popEnd: '2027-06-30',
      ceilingHours: 400,
      fundedHours: 400,
      start: '2027-03-01',
      templateId: template!.id,
    });
    const impact = report(sampleProgram, mutation);
    expect(impact.warnings.some((warning) => warning.kind === 'ceiling' && warning.id === 'to-1847')).toBe(true);
  });

  it('stops on a dependency cycle', () => {
    const located = findTask(sampleProgram, 'task-fr-plan');
    expect(located).toBeTruthy();
    const mutation = updateTask(sampleProgram, 'task-fr-plan', {
      dependencies: [{ predecessorId: 'task-fr-trr', type: 'FS', lagDays: 0 }],
    });
    expect(findCycles(mutation.program.taskOrders.flatMap((taskOrder) => taskOrder.projects.flatMap((project) => project.tasks))).length).toBeGreaterThan(0);
    expect(mutation.stable).toBe(false);
    const impact = report(sampleProgram, mutation);
    expect(impact.warnings.some((warning) => warning.kind === 'cycle' || warning.kind === 'unresolved')).toBe(true);
  });
});

describe('template instantiation', () => {
  it('places a standard test event in finish-to-start order', () => {
    const template = sampleProgram.templates[0]!;
    const created = instantiateTemplate(sampleProgram, template, '2027-03-02');
    expect(created.tasks.map((item) => item.name)).toEqual([
      'Planning',
      'Test readiness review',
      'Test execution',
      'Data reduction',
      'Report writing',
    ]);
    const [planning, trr, execution] = created.tasks;
    expect(trr!.start > planning!.start).toBe(true);
    expect(execution!.dependencies[0]?.predecessorId).toBe(trr!.id);
    expect(created.deliverables.map((item) => item.name)).toContain('Data package');
    expect(created.tasks.reduce((sum, item) => sum + item.hours, 0)).toBe(320);
  });
});

describe('relaxSchedule', () => {
  it('follows a start-to-start link', () => {
    const before: Task[] = [
      {
        id: 'a',
        name: 'A',
        laborCategoryId: 'cat',
        start: '2026-11-02',
        durationDays: 5,
        hours: 10,
        assignments: [],
        dependencies: [],
      },
      {
        id: 'b',
        name: 'B',
        laborCategoryId: 'cat',
        start: '2026-11-02',
        durationDays: 3,
        hours: 10,
        assignments: [],
        dependencies: [{ predecessorId: 'a', type: 'SS', lagDays: 0 }],
      },
    ];
    const after = before.map((task) => (task.id === 'a' ? { ...task, start: '2026-11-05' } : { ...task }));
    const relaxed = relaxSchedule(before, after, new Set(['a']));
    expect(relaxed.stable).toBe(true);
    expect(relaxed.tasks.find((task) => task.id === 'b')?.start).toBe('2026-11-05');
  });
});
