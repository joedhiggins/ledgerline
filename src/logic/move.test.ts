import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { applyMove, moveSelection, type MoveMode } from './move';
import { findTask } from './tree';
import { timelineWheelPreventsPageZoom } from './zoom';

function ids(mode: MoveMode, includeOtherProjects = false): string[] {
  return moveSelection(sampleProgram, {
    kind: 'task',
    id: 'task-fr-exec',
    delta: 3,
    mode,
    includeOtherProjects,
  }).taskIds.sort();
}

function changedTasks(mode: MoveMode, includeOtherProjects = false): string[] {
  const next = applyMove(sampleProgram, {
    kind: 'task',
    id: 'task-fr-exec',
    delta: 3,
    mode,
    includeOtherProjects,
  }).program;
  const changed: string[] = [];
  for (const taskOrder of next.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        const before = findTask(sampleProgram, task.id);
        if (before && before.task.start !== task.start) changed.push(task.id);
      }
    }
  }
  return changed.sort();
}

describe('move mode selection', () => {
  it('moves only the chosen deliverable date', () => {
    const selection = moveSelection(sampleProgram, {
      kind: 'deliverable',
      id: 'del-fr-report',
      delta: 4,
      mode: 'item',
      includeOtherProjects: false,
    });
    expect(selection.taskIds).toEqual([]);
    expect(selection.deliverableIds).toEqual(['del-fr-report']);
    const next = applyMove(sampleProgram, {
      kind: 'deliverable',
      id: 'del-fr-report',
      delta: 4,
      mode: 'dependents',
      includeOtherProjects: false,
    }).program;
    const moved = findTask(next, 'task-fr-report');
    const before = findTask(sampleProgram, 'task-fr-report');
    expect(moved?.task.start).toBe(before?.task.start);
  });

  it('moves only the chosen task', () => {
    expect(ids('item')).toEqual(['task-fr-exec']);
    expect(changedTasks('item')).toEqual(['task-fr-exec']);
  });

  it('keeps the current dependent push and does not pull predecessors', () => {
    expect(ids('dependents')).toEqual(['task-fr-exec']);
    const changed = changedTasks('dependents');
    expect(changed).toContain('task-fr-exec');
    expect(changed).toContain('task-fr-data');
    expect(changed).not.toContain('task-fr-plan');
  });

  it('shifts the whole connected network, including predecessors', () => {
    const selected = ids('connected');
    expect(selected).toContain('task-fr-plan');
    expect(selected).toContain('task-fr-exec');
    expect(selected).toContain('task-kb-exec');
    expect(changedTasks('connected')).toEqual(selected);
  });

  it('shifts later work in the project, and other projects only when asked', () => {
    const here = ids('future');
    expect(here).toContain('task-fr-exec');
    expect(here).toContain('task-fr-data');
    expect(here).not.toContain('task-fr-plan');
    expect(here).not.toContain('task-kb-exec');
    const everywhere = ids('future', true);
    expect(everywhere).toContain('task-kb-exec');
    expect(everywhere).not.toContain('task-fr-plan');
  });
});

describe('timeline wheel', () => {
  it('cancels page zoom only for ctrl or cmd wheel', () => {
    expect(timelineWheelPreventsPageZoom({ ctrlKey: true, metaKey: false })).toBe(true);
    expect(timelineWheelPreventsPageZoom({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(timelineWheelPreventsPageZoom({ ctrlKey: false, metaKey: false })).toBe(false);
  });
});
