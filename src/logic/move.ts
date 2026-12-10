import { formatDelta } from './dates';
import { shiftDeliverable, shiftProject, shiftSelection, shiftTasks } from './mutate';
import { allTasks, findDeliverable, findProject, findTask } from './tree';
import type { Deliverable, Program, Task } from '../types';
import type { Mutation } from './mutate';

export type MoveMode = 'item' | 'dependents' | 'connected' | 'future';

export interface MoveSpec {
  kind: 'task' | 'deliverable' | 'project';
  id: string;
  delta: number;
  mode: MoveMode;
  includeOtherProjects: boolean;
  taskPatch?: Partial<Task>;
  deliverablePatch?: Partial<Deliverable>;
}

export interface MoveSelection {
  taskIds: string[];
  deliverableIds: string[];
  followDependents: boolean;
  pinUnselectedDeliverables: boolean;
}

function projectIdOf(program: Program, spec: MoveSpec): string | null {
  if (spec.kind === 'project') return spec.id;
  if (spec.kind === 'task') return findTask(program, spec.id)?.project.id ?? null;
  return findDeliverable(program, spec.id)?.project.id ?? null;
}

function anchorStart(program: Program, spec: MoveSpec): string | null {
  if (spec.kind === 'task') return findTask(program, spec.id)?.task.start ?? null;
  if (spec.kind === 'deliverable') return findDeliverable(program, spec.id)?.deliverable.date ?? null;
  return findProject(program, spec.id)?.project.popStart ?? null;
}

function connectedTaskIds(program: Program, seeds: string[]): string[] {
  const adjacent = new Map<string, Set<string>>();
  const link = (left: string, right: string) => {
    if (!adjacent.has(left)) adjacent.set(left, new Set());
    if (!adjacent.has(right)) adjacent.set(right, new Set());
    adjacent.get(left)!.add(right);
    adjacent.get(right)!.add(left);
  };
  const known = new Set(allTasks(program).map((task) => task.id));
  for (const task of allTasks(program)) {
    for (const dependency of task.dependencies) {
      if (known.has(dependency.predecessorId)) link(task.id, dependency.predecessorId);
    }
  }
  const seen = new Set<string>();
  const stack = seeds.filter((id) => known.has(id));
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of adjacent.get(id) ?? []) {
      if (!seen.has(next)) stack.push(next);
    }
  }
  return [...seen];
}

function tasksIn(program: Program, projectId: string | null, everyProject: boolean): { id: string; start: string; projectId: string }[] {
  const rows: { id: string; start: string; projectId: string }[] = [];
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      if (!everyProject && project.id !== projectId) continue;
      for (const task of project.tasks) rows.push({ id: task.id, start: task.start, projectId: project.id });
    }
  }
  return rows;
}

function deliverablesIn(program: Program, projectId: string | null, everyProject: boolean): { id: string; date: string }[] {
  const rows: { id: string; date: string }[] = [];
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      if (!everyProject && project.id !== projectId) continue;
      for (const deliverable of project.deliverables) rows.push({ id: deliverable.id, date: deliverable.date });
    }
  }
  return rows;
}

/** Which tasks and deliverables a move mode will shift, before the scheduler runs. */
export function moveSelection(program: Program, spec: MoveSpec): MoveSelection {
  const projectId = projectIdOf(program, spec);
  const empty = { taskIds: [] as string[], deliverableIds: [] as string[], followDependents: false, pinUnselectedDeliverables: false };
  if (spec.mode === 'item') {
    if (spec.kind === 'task') return { ...empty, taskIds: [spec.id] };
    if (spec.kind === 'deliverable') return { ...empty, deliverableIds: [spec.id] };
    const project = findProject(program, spec.id)?.project;
    return {
      ...empty,
      taskIds: project?.tasks.map((task) => task.id) ?? [],
      deliverableIds: project?.deliverables.map((item) => item.id) ?? [],
    };
  }
  if (spec.mode === 'dependents') {
    if (spec.kind === 'deliverable') return { ...empty, deliverableIds: [spec.id] };
    if (spec.kind === 'project') {
      const project = findProject(program, spec.id)?.project;
      return {
        ...empty,
        taskIds: project?.tasks.map((task) => task.id) ?? [],
        followDependents: true,
      };
    }
    return { ...empty, taskIds: [spec.id], followDependents: true };
  }
  if (spec.mode === 'connected') {
    const seeds = spec.kind === 'project'
      ? findProject(program, spec.id)?.project.tasks.map((task) => task.id) ?? []
      : spec.kind === 'deliverable'
        ? [findDeliverable(program, spec.id)?.deliverable.linkedTaskId].filter((id): id is string => Boolean(id))
        : [spec.id];
    const taskIds = connectedTaskIds(program, seeds);
    const deliverableIds = spec.kind === 'deliverable' ? [spec.id] : [];
    return { taskIds, deliverableIds, followDependents: false, pinUnselectedDeliverables: false };
  }
  const anchor = anchorStart(program, spec);
  if (!anchor) return empty;
  const every = spec.includeOtherProjects;
  const taskIds = tasksIn(program, projectId, every).filter((task) => task.start >= anchor).map((task) => task.id);
  const deliverableIds = deliverablesIn(program, projectId, every).filter((item) => item.date >= anchor).map((item) => item.id);
  if (spec.kind === 'task' && !taskIds.includes(spec.id)) taskIds.push(spec.id);
  if (spec.kind === 'deliverable' && !deliverableIds.includes(spec.id)) deliverableIds.push(spec.id);
  return { taskIds, deliverableIds, followDependents: false, pinUnselectedDeliverables: true };
}

function withPatches(spec: MoveSpec, result: Mutation): Mutation {
  let next = result.program;
  if (spec.kind === 'task' && spec.taskPatch) {
    const { start: _start, ...rest } = spec.taskPatch;
    next = {
      ...next,
      taskOrders: next.taskOrders.map((taskOrder) => ({
        ...taskOrder,
        projects: taskOrder.projects.map((project) => ({
          ...project,
          tasks: project.tasks.map((task) => (task.id === spec.id ? { ...task, ...rest, id: task.id, start: task.start } : task)),
        })),
      })),
    };
  }
  if (spec.kind === 'deliverable' && spec.deliverablePatch) {
    const { date: _date, ...rest } = spec.deliverablePatch;
    next = {
      ...next,
      taskOrders: next.taskOrders.map((taskOrder) => ({
        ...taskOrder,
        projects: taskOrder.projects.map((project) => ({
          ...project,
          deliverables: project.deliverables.map((deliverable) => (
            deliverable.id === spec.id ? { ...deliverable, ...rest, id: deliverable.id, date: deliverable.date } : deliverable
          )),
        })),
      })),
    };
  }
  return { ...result, program: next };
}

export function applyMove(program: Program, spec: MoveSpec): Mutation {
  if (spec.mode === 'dependents' && spec.kind === 'project') return shiftProject(program, spec.id, spec.delta);
  if (spec.mode === 'dependents' && spec.kind === 'task') {
    return withPatches(spec, shiftTasks(program, [spec.id], spec.delta));
  }
  if (spec.mode === 'dependents' && spec.kind === 'deliverable') {
    return withPatches(spec, shiftDeliverable(program, spec.id, spec.delta));
  }
  const selection = moveSelection(program, spec);
  const locatedTask = spec.kind === 'task' ? findTask(program, spec.id) : null;
  const locatedDeliverable = spec.kind === 'deliverable' ? findDeliverable(program, spec.id) : null;
  const locatedProject = spec.kind === 'project' ? findProject(program, spec.id) : null;
  const name = locatedTask?.task.name ?? locatedDeliverable?.deliverable.name ?? locatedProject?.project.name ?? 'item';
  const result = shiftSelection(
    program,
    selection.taskIds,
    selection.deliverableIds,
    spec.delta,
    selection.followDependents,
    selection.pinUnselectedDeliverables,
    `Shifted "${name}" by ${formatDelta(spec.delta)}`,
  );
  return withPatches(spec, result);
}
