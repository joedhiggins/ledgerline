import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { comparePlans } from './compare';
import { stripPlanEnvelope } from './draft';
import { shiftProject, shiftTasks, updateTask } from './mutate';

const base = stripPlanEnvelope(sampleProgram);

describe('compare plans', () => {
  it('reports no changes for the same plan', () => {
    const comparison = comparePlans(base, structuredClone(base));
    expect(comparison.changes).toEqual([]);
    expect(comparison.scheduleShifts.tasks).toEqual([]);
    expect(comparison.loadChanges).toEqual([]);
    expect(comparison.ceilings).toEqual([]);
    expect(comparison.popOverruns).toEqual([]);
  });

  it('matches a re-keyed task by name and parent instead of delete plus add', () => {
    const copy = structuredClone(base);
    const task = copy.taskOrders[0]?.projects[0]?.tasks.find((item) => item.id === 'task-fr-exec');
    expect(task).toBeTruthy();
    task!.id = 'task-fr-exec-rekeyed';
    for (const project of copy.taskOrders.flatMap((order) => order.projects)) {
      for (const item of project.tasks) {
        item.dependencies = item.dependencies.map((dependency) =>
          dependency.predecessorId === 'task-fr-exec' ? { ...dependency, predecessorId: 'task-fr-exec-rekeyed' } : dependency,
        );
      }
      for (const deliverable of project.deliverables) {
        if (deliverable.linkedTaskId === 'task-fr-exec') deliverable.linkedTaskId = 'task-fr-exec-rekeyed';
      }
    }
    const comparison = comparePlans(base, copy);
    expect(comparison.matchedByName).toBeGreaterThan(0);
    expect(comparison.changes.some((change) => change.entity === 'task' && change.status === 'added' && change.name.includes('execution'))).toBe(false);
    expect(comparison.changes.some((change) => change.entity === 'task' && change.status === 'removed')).toBe(false);
  });

  it('shows schedule shifts, dependency follow-ons, load, and period overruns', () => {
    const shifted = shiftTasks(base, ['task-fr-exec'], 14).program;
    const comparison = comparePlans(base, shifted, 'Shift FR execution');
    expect(comparison.scheduleShifts.tasks.some((move) => move.taskId === 'task-fr-exec')).toBe(true);
    expect(comparison.scheduleShifts.tasks.some((move) => move.taskId === 'task-kb-exec' && !move.direct)).toBe(true);
    expect(comparison.scheduleShifts.deliverables.length).toBeGreaterThan(0);
    expect(comparison.dependencyEffects.some((effect) => effect.kind === 'shifted')).toBe(true);
    expect(comparison.loadChanges.length).toBeGreaterThan(0);
    expect(comparison.loadChanges.every((row) => row.personName.length > 0)).toBe(true);
  });

  it('shows ceiling and funded changes from planned hours', () => {
    const raised = updateTask(base, 'task-fr-exec', { hours: 800 }).program;
    const comparison = comparePlans(base, raised);
    const ceiling = comparison.ceilings.find((row) => row.scope === 'task-order' && row.id === 'to-1847');
    expect(ceiling).toBeTruthy();
    expect(ceiling!.afterPlanned).toBeGreaterThan(ceiling!.beforePlanned);
    expect(ceiling!.afterCeiling).toBe(ceiling!.beforeCeiling);
    expect(comparison.warnings.some((warning) => warning.kind === 'ceiling')).toBe(true);
  });

  it('shows a period-of-performance overrun from the existing impact check', () => {
    const slipped = shiftProject(base, 'project-harbor-line', 21).program;
    const comparison = comparePlans(base, slipped);
    expect(comparison.popOverruns.length).toBeGreaterThan(0);
    expect(comparison.popOverruns.every((warning) => warning.kind === 'outside-pop')).toBe(true);
    expect(comparison.changes.some((change) => change.field === 'start' || change.field === 'date')).toBe(true);
  });

  it('lists a dependency that was added', () => {
    const task = base.taskOrders[0]?.projects[0]?.tasks.find((item) => item.id === 'task-fr-report');
    expect(task).toBeTruthy();
    const next = updateTask(base, 'task-fr-report', {
      dependencies: [...task!.dependencies, { predecessorId: 'task-fr-plan', type: 'SS', lagDays: 1 }],
    }).program;
    const comparison = comparePlans(base, next);
    expect(comparison.changes.some((change) => change.entity === 'dependency' && change.status === 'added')).toBe(true);
    expect(comparison.dependencyEffects.some((effect) => effect.kind === 'added')).toBe(true);
  });

  it('lists person note and plan rule changes', () => {
    const next = structuredClone(base);
    const person = next.people.find((item) => item.id === 'person-rivera');
    person!.notes = 'Fictional note: no travel during the Falcon Ridge window.';
    const rule = next.rules.find((item) => item.id === 'rule-load-85');
    rule!.enabled = false;
    next.rules = next.rules.filter((item) => item.id !== 'rule-review-buffer');
    next.rules.push({
      id: 'rule-fictional-buffer',
      text: 'Leave a fictional week of slack before the data package.',
      enabled: true,
    });
    const comparison = comparePlans(base, next);
    expect(comparison.changes.some((change) => change.entity === 'person' && change.field === 'notes' && change.entityId === 'person-rivera')).toBe(true);
    expect(comparison.changes.some((change) => change.entity === 'rule' && change.field === 'enabled' && change.entityId === 'rule-load-85')).toBe(true);
    expect(comparison.changes.some((change) => change.entity === 'rule' && change.status === 'removed' && change.entityId === 'rule-review-buffer')).toBe(true);
    expect(comparison.changes.some((change) => change.entity === 'rule' && change.status === 'added' && change.name.includes('slack'))).toBe(true);
  });

  it('matches a re-keyed plan rule by its text', () => {
    const next = structuredClone(base);
    const rule = next.rules.find((item) => item.id === 'rule-load-85');
    rule!.id = 'rule-load-85-rekeyed';
    const comparison = comparePlans(base, next);
    expect(comparison.changes.filter((change) => change.entity === 'rule')).toEqual([]);
    expect(comparison.matchedByName).toBe(1);
  });
});
