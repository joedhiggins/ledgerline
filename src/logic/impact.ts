import { taskEnd } from './dates';
import { forecastCost, fundsDeltas, type FundsDelta } from './funds';
import { loadPercent, personWeekLoads, timelineWeeks } from './load';
import { allTasks, findDeliverable, findTask, plannedHours } from './tree';
import type { Program, Task } from '../types';

export interface MovedTask {
  taskId: string;
  name: string;
  projectName: string;
  taskOrderNumber: string;
  from: string;
  to: string;
  fromEnd: string;
  toEnd: string;
  direct: boolean;
}

export interface MovedDeliverable {
  id: string;
  name: string;
  projectName: string;
  from: string;
  to: string;
}

export type ImpactWarning =
  | {
      kind: 'outside-pop';
      entity: 'task' | 'deliverable';
      id: string;
      name: string;
      projectName: string;
      scope: 'project' | 'task-order';
      scopeName: string;
      dateLabel: 'starts' | 'ends';
      date: string;
      popStart: string;
      popEnd: string;
      introduced: boolean;
    }
  | {
      kind: 'over-allocation';
      personId: string;
      personName: string;
      weekStart: string;
      beforeHours: number;
      afterHours: number;
      beforePercent: number;
      afterPercent: number;
      capacity: number;
      introduced: boolean;
    }
  | {
      kind: 'ceiling';
      scope: 'task-order' | 'project';
      id: string;
      name: string;
      beforePlanned: number;
      afterPlanned: number;
      ceiling: number;
      introduced: boolean;
    }
  | {
      kind: 'constraint-held';
      taskId: string;
      name: string;
      requestedStart: string;
      actualStart: string;
    }
  | {
      kind: 'cycle';
      taskIds: string[];
    }
  | {
      kind: 'unresolved';
    };

export interface ResolvedLoad {
  personId: string;
  personName: string;
  weekStart: string;
  beforePercent: number;
  afterPercent: number;
}

export interface ImpactReport {
  hoursDelta: number;
  costDelta: number;
  action: string;
  moves: MovedTask[];
  deliverableMoves: MovedDeliverable[];
  warnings: ImpactWarning[];
  resolved: ResolvedLoad[];
  funds: FundsDelta[];
  stable: boolean;
}

function popBreach(
  start: string,
  end: string,
  popStart: string,
  popEnd: string,
): { dateLabel: 'starts' | 'ends'; date: string } | null {
  if (start < popStart) return { dateLabel: 'starts', date: start };
  if (end > popEnd) return { dateLabel: 'ends', date: end };
  return null;
}

function taskMap(program: Program): Map<string, { task: Task; projectName: string; taskOrderNumber: string; popStart: string; popEnd: string; toPopStart: string; toPopEnd: string; toName: string }> {
  const map = new Map<string, { task: Task; projectName: string; taskOrderNumber: string; popStart: string; popEnd: string; toPopStart: string; toPopEnd: string; toName: string }>();
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        map.set(task.id, {
          task,
          projectName: project.name,
          taskOrderNumber: taskOrder.number,
          popStart: project.popStart,
          popEnd: project.popEnd,
          toPopStart: taskOrder.popStart,
          toPopEnd: taskOrder.popEnd,
          toName: taskOrder.number,
        });
      }
    }
  }
  return map;
}

export function analyzeImpact(
  before: Program,
  after: Program,
  action: string,
  directIds: Set<string>,
  requestedStarts: Map<string, string>,
  stable: boolean,
  cycles: string[][],
): ImpactReport {
  const beforeTasks = taskMap(before);
  const afterTasks = taskMap(after);
  const moves: MovedTask[] = [];

  for (const [id, located] of afterTasks) {
    const prev = beforeTasks.get(id);
    if (!prev) continue;
    if (prev.task.start === located.task.start && taskEnd(prev.task.start, prev.task.durationDays) === taskEnd(located.task.start, located.task.durationDays)) {
      continue;
    }
    moves.push({
      taskId: id,
      name: located.task.name,
      projectName: located.projectName,
      taskOrderNumber: located.taskOrderNumber,
      from: prev.task.start,
      to: located.task.start,
      fromEnd: taskEnd(prev.task.start, prev.task.durationDays),
      toEnd: taskEnd(located.task.start, located.task.durationDays),
      direct: directIds.has(id),
    });
  }

  const deliverableMoves: MovedDeliverable[] = [];
  for (const taskOrder of after.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const deliverable of project.deliverables) {
        const prev = findDeliverable(before, deliverable.id);
        if (!prev || prev.deliverable.date === deliverable.date) continue;
        deliverableMoves.push({
          id: deliverable.id,
          name: deliverable.name,
          projectName: project.name,
          from: prev.deliverable.date,
          to: deliverable.date,
        });
      }
    }
  }

  const warnings: ImpactWarning[] = [];

  function considerPop(input: {
    entity: 'task' | 'deliverable';
    id: string;
    name: string;
    projectName: string;
    scope: 'project' | 'task-order';
    scopeName: string;
    start: string;
    end: string;
    popStart: string;
    popEnd: string;
    beforeStart: string | null;
    beforeEnd: string | null;
    beforePopStart: string | null;
    beforePopEnd: string | null;
    dateLabelForPoint?: boolean;
  }) {
    const now = popBreach(input.start, input.end, input.popStart, input.popEnd);
    if (!now) return;
    const was =
      input.beforeStart && input.beforeEnd && input.beforePopStart && input.beforePopEnd
        ? popBreach(input.beforeStart, input.beforeEnd, input.beforePopStart, input.beforePopEnd)
        : null;
    const moved = input.beforeStart !== input.start || input.beforeEnd !== input.end;
    const windowChanged = input.beforePopStart !== input.popStart || input.beforePopEnd !== input.popEnd;
    if (was && !moved && !windowChanged) return;
    warnings.push({
      kind: 'outside-pop',
      entity: input.entity,
      id: input.id,
      name: input.name,
      projectName: input.projectName,
      scope: input.scope,
      scopeName: input.scopeName,
      dateLabel: input.dateLabelForPoint ? 'ends' : now.dateLabel,
      date: input.dateLabelForPoint ? input.start : now.date,
      popStart: input.popStart,
      popEnd: input.popEnd,
      introduced: !was,
    });
  }

  for (const [id, located] of afterTasks) {
    const prev = beforeTasks.get(id);
    const end = taskEnd(located.task.start, located.task.durationDays);
    const beforeEnd = prev ? taskEnd(prev.task.start, prev.task.durationDays) : null;
    considerPop({
      entity: 'task',
      id,
      name: located.task.name,
      projectName: located.projectName,
      scope: 'project',
      scopeName: located.projectName,
      start: located.task.start,
      end,
      popStart: located.popStart,
      popEnd: located.popEnd,
      beforeStart: prev?.task.start ?? null,
      beforeEnd,
      beforePopStart: prev?.popStart ?? null,
      beforePopEnd: prev?.popEnd ?? null,
    });
    const sameWindow = located.popStart === located.toPopStart && located.popEnd === located.toPopEnd;
    if (!sameWindow) {
      considerPop({
        entity: 'task',
        id,
        name: located.task.name,
        projectName: located.projectName,
        scope: 'task-order',
        scopeName: located.toName,
        start: located.task.start,
        end,
        popStart: located.toPopStart,
        popEnd: located.toPopEnd,
        beforeStart: prev?.task.start ?? null,
        beforeEnd,
        beforePopStart: prev?.toPopStart ?? null,
        beforePopEnd: prev?.toPopEnd ?? null,
      });
    }
  }

  for (const taskOrder of after.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const deliverable of project.deliverables) {
        const prev = findDeliverable(before, deliverable.id);
        considerPop({
          entity: 'deliverable',
          id: deliverable.id,
          name: deliverable.name,
          projectName: project.name,
          scope: 'project',
          scopeName: project.name,
          start: deliverable.date,
          end: deliverable.date,
          popStart: project.popStart,
          popEnd: project.popEnd,
          beforeStart: prev?.deliverable.date ?? null,
          beforeEnd: prev?.deliverable.date ?? null,
          beforePopStart: prev?.project.popStart ?? null,
          beforePopEnd: prev?.project.popEnd ?? null,
          dateLabelForPoint: true,
        });
        const sameWindow = project.popStart === taskOrder.popStart && project.popEnd === taskOrder.popEnd;
        if (!sameWindow) {
          considerPop({
            entity: 'deliverable',
            id: deliverable.id,
            name: deliverable.name,
            projectName: project.name,
            scope: 'task-order',
            scopeName: taskOrder.number,
            start: deliverable.date,
            end: deliverable.date,
            popStart: taskOrder.popStart,
            popEnd: taskOrder.popEnd,
            beforeStart: prev?.deliverable.date ?? null,
            beforeEnd: prev?.deliverable.date ?? null,
            beforePopStart: prev?.taskOrder.popStart ?? null,
            beforePopEnd: prev?.taskOrder.popEnd ?? null,
            dateLabelForPoint: true,
          });
        }
      }
    }
  }

  const beforeWeeks = new Set(timelineWeeks(before));
  const afterWeeks = new Set(timelineWeeks(after));
  const weeks = [...new Set([...beforeWeeks, ...afterWeeks])].sort();
  const beforeLoad = personWeekLoads(before, weeks);
  const afterLoad = personWeekLoads(after, weeks);
  const resolved: ResolvedLoad[] = [];

  for (const person of after.people) {
    const beforePerson = before.people.find((item) => item.id === person.id);
    const capacity = person.weeklyCapacityHours;
    const beforeCapacity = beforePerson?.weeklyCapacityHours ?? capacity;
    const seen = new Set<string>();
    const beforeCells = beforeLoad.get(person.id);
    const afterCells = afterLoad.get(person.id);
    if (beforeCells) for (const week of beforeCells.keys()) seen.add(week);
    if (afterCells) for (const week of afterCells.keys()) seen.add(week);
    for (const week of seen) {
      const beforeHours = beforeCells?.get(week)?.hours ?? 0;
      const afterHours = afterCells?.get(week)?.hours ?? 0;
      const beforePercent = loadPercent(beforeHours, beforeCapacity);
      const afterPercent = loadPercent(afterHours, capacity);
      const wasOver = beforePercent > 100.5;
      const nowOver = afterPercent > 100.5;
      if (nowOver && afterPercent > beforePercent + 0.5) {
        warnings.push({
          kind: 'over-allocation',
          personId: person.id,
          personName: person.name,
          weekStart: week,
          beforeHours,
          afterHours,
          beforePercent,
          afterPercent,
          capacity,
          introduced: !wasOver,
        });
      } else if (wasOver && !nowOver) {
        resolved.push({
          personId: person.id,
          personName: person.name,
          weekStart: week,
          beforePercent,
          afterPercent,
        });
      }
    }
  }

  for (const taskOrder of after.taskOrders) {
    const prev = before.taskOrders.find((item) => item.id === taskOrder.id);
    const afterPlanned = plannedHours(taskOrder.projects.flatMap((project) => project.tasks));
    const beforePlanned = prev ? plannedHours(prev.projects.flatMap((project) => project.tasks)) : 0;
    if (afterPlanned > taskOrder.ceilingHours + 0.05 && afterPlanned > beforePlanned + 0.05) {
      warnings.push({
        kind: 'ceiling',
        scope: 'task-order',
        id: taskOrder.id,
        name: taskOrder.number,
        beforePlanned,
        afterPlanned,
        ceiling: taskOrder.ceilingHours,
        introduced: beforePlanned <= (prev?.ceilingHours ?? taskOrder.ceilingHours) + 0.05,
      });
    }
    for (const project of taskOrder.projects) {
      const prevProject = prev?.projects.find((item) => item.id === project.id);
      const projectAfter = plannedHours(project.tasks);
      const projectBefore = prevProject ? plannedHours(prevProject.tasks) : 0;
      if (projectAfter > project.ceilingHours + 0.05 && projectAfter > projectBefore + 0.05) {
        warnings.push({
          kind: 'ceiling',
          scope: 'project',
          id: project.id,
          name: project.name,
          beforePlanned: projectBefore,
          afterPlanned: projectAfter,
          ceiling: project.ceilingHours,
          introduced: projectBefore <= (prevProject?.ceilingHours ?? project.ceilingHours) + 0.05,
        });
      }
    }
  }

  for (const [taskId, requested] of requestedStarts) {
    const located = findTask(after, taskId);
    if (!located) continue;
    if (located.task.start > requested) {
      warnings.push({
        kind: 'constraint-held',
        taskId,
        name: located.task.name,
        requestedStart: requested,
        actualStart: located.task.start,
      });
    }
  }

  if (cycles.length > 0) {
    warnings.push({ kind: 'cycle', taskIds: [...new Set(cycles.flat())] });
  }
  if (!stable) warnings.push({ kind: 'unresolved' });

  const rank: Record<ImpactWarning['kind'], number> = {
    'outside-pop': 0,
    'over-allocation': 1,
    ceiling: 2,
    'constraint-held': 3,
    cycle: 4,
    unresolved: 5,
  };
  warnings.sort((a, b) => rank[a.kind] - rank[b.kind]);

  const cost = (plan: Program) => plan.taskOrders.reduce((sum, order) => sum + forecastCost(plan, order), 0);
  const hoursDelta = plannedHours(allTasks(after)) - plannedHours(allTasks(before));
  const costDelta = cost(after) - cost(before);
  return { hoursDelta, costDelta, action, moves, deliverableMoves, warnings, resolved, funds: fundsDeltas(before, after), stable };
}
