import { addDays, taskEnd } from './dates';
import type { Dependency, DependencyType, Task } from '../types';

export function requiredStart(
  pred: Pick<Task, 'start' | 'durationDays'>,
  dep: Pick<Dependency, 'type' | 'lagDays'>,
  succDuration: number,
): string {
  const lag = dep.lagDays || 0;
  const predEnd = taskEnd(pred.start, pred.durationDays);
  const span = Math.max(1, Math.round(succDuration));
  switch (dep.type) {
    case 'FS':
      return addDays(predEnd, 1 + lag);
    case 'SS':
      return addDays(pred.start, lag);
    case 'FF':
      return addDays(addDays(predEnd, lag), -(span - 1));
    case 'SF':
      return addDays(addDays(pred.start, lag), -(span - 1));
    default: {
      const never: never = dep.type;
      return never;
    }
  }
}

export function dependencyKey(predId: string, succId: string, type: DependencyType): string {
  return `${predId}>${succId}>${type}`;
}

function cloneTask(task: Task): Task {
  return {
    ...task,
    assignments: task.assignments.map((assignment) => ({ ...assignment })),
    dependencies: task.dependencies.map((dep) => ({ ...dep })),
  };
}

export function findCycles(tasks: Task[]): string[][] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  function walk(id: string) {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      const at = stack.indexOf(id);
      if (at >= 0) cycles.push(stack.slice(at));
      return;
    }
    visiting.add(id);
    stack.push(id);
    const task = byId.get(id);
    if (task) {
      for (const dep of task.dependencies) {
        if (byId.has(dep.predecessorId)) walk(dep.predecessorId);
      }
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
  }

  for (const task of tasks) walk(task.id);
  return cycles;
}

export interface RelaxResult {
  tasks: Task[];
  stable: boolean;
}

/**
 * Keep dependency constraints true after a direct edit.
 * Direct tasks stay on the start the caller set, unless a predecessor forbids it.
 * A successor that was tight against a predecessor follows that predecessor.
 */
export function relaxSchedule(before: Task[], after: Task[], directIds: Set<string>, followDependents = true): RelaxResult {
  const beforeById = new Map(before.map((task) => [task.id, task]));
  const tasks = after.map(cloneTask);
  const snug = new Set<string>();

  for (const succ of before) {
    for (const dep of succ.dependencies) {
      const pred = beforeById.get(dep.predecessorId);
      if (!pred) continue;
      if (succ.start === requiredStart(pred, dep, succ.durationDays)) {
        snug.add(dependencyKey(pred.id, succ.id, dep.type));
      }
    }
  }

  const limit = Math.max(2, tasks.length + 2);
  let stable = true;
  for (let pass = 0; pass < limit; pass += 1) {
    let changed = false;
    const byId = new Map(tasks.map((task) => [task.id, task]));
    for (const task of tasks) {
      const floors: string[] = [];
      const follow: string[] = [];
      for (const dep of task.dependencies) {
        const pred = byId.get(dep.predecessorId);
        const predBefore = beforeById.get(dep.predecessorId);
        if (!pred) continue;
        const req = requiredStart(pred, dep, task.durationDays);
        floors.push(req);
        const predChanged =
          !predBefore ||
          pred.start !== predBefore.start ||
          taskEnd(pred.start, pred.durationDays) !== taskEnd(predBefore.start, predBefore.durationDays);
        if (
          followDependents &&
          !directIds.has(task.id) &&
          predChanged &&
          snug.has(dependencyKey(pred.id, task.id, dep.type))
        ) {
          follow.push(req);
        }
      }
      let desired = task.start;
      if (!directIds.has(task.id) && follow.length > 0) {
        desired = follow.reduce((a, b) => (a > b ? a : b));
      }
      let next = desired;
      if (followDependents || directIds.has(task.id)) {
        for (const floor of floors) {
          if (next < floor) next = floor;
        }
      }
      if (next !== task.start) {
        task.start = next;
        changed = true;
      }
    }
    if (!changed) {
      stable = true;
      break;
    }
    if (pass === limit - 1) stable = false;
  }

  return { tasks, stable };
}
