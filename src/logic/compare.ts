/**
 * COMPARE (issue #10).
 *
 * Pure diff of two plans plus the impacts the board already computes.
 * Items match by id, then by name plus parent task order and parent project
 * when ids differ. Unchanged work is not reported as a delete plus an add.
 * Impact figures come from analyzeImpact, personWeekLoads, and plannedHours.
 */

import { formatShort } from './dates';
import { analyzeImpact, type ImpactWarning, type MovedDeliverable, type MovedTask } from './impact';
import { loadPercent, personWeekLoads, timelineWeeks } from './load';
import { findCycles } from './schedule';
import { allTasks, plannedHours } from './tree';
import type { Deliverable, LaborCategory, Person, PlanRule, Program, Project, ProjectPreset, Task, TaskOrder, TaskTemplate } from '../types';

export interface PlanChange {
  id: string;
  entity: 'program' | 'labor-category' | 'person' | 'rule' | 'template' | 'preset' | 'task-order' | 'project' | 'task' | 'deliverable' | 'assignment' | 'dependency';
  status: 'added' | 'removed' | 'changed';
  entityId: string;
  name: string;
  taskOrderNumber?: string;
  projectName?: string;
  field?: string;
  before?: string;
  after?: string;
  /** `name` means the ids differed and the row was matched by name and parent. */
  matchedBy: 'id' | 'name' | 'none';
}

export interface LoadChange {
  personId: string;
  personName: string;
  weekStart: string;
  beforeHours: number;
  afterHours: number;
  beforePercent: number;
  afterPercent: number;
  capacity: number;
}

export interface CeilingChange {
  scope: 'task-order' | 'project';
  id: string;
  name: string;
  taskOrderNumber?: string;
  beforePlanned: number;
  afterPlanned: number;
  beforeCeiling: number;
  afterCeiling: number;
  beforeFunded: number;
  afterFunded: number;
  beforePercentOfCeiling: number;
  afterPercentOfCeiling: number;
  beforePercentOfFunded: number;
  afterPercentOfFunded: number;
}

export interface DependencyEffect {
  kind: 'added' | 'removed' | 'changed' | 'shifted' | 'cycle';
  text: string;
}

export interface PlanComparison {
  changes: PlanChange[];
  matchedByName: number;
  scheduleShifts: { tasks: MovedTask[]; deliverables: MovedDeliverable[] };
  dependencyEffects: DependencyEffect[];
  popOverruns: ImpactWarning[];
  ceilings: CeilingChange[];
  loadChanges: LoadChange[];
  /** Funds projection deltas from the existing impact helper. */
  funds: ReturnType<typeof analyzeImpact>['funds'];
  warnings: ImpactWarning[];
}

interface Bag<T> {
  id: string;
  key: string;
  value: T;
}

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stable(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function same(before: unknown, after: unknown): boolean {
  const empty = (value: unknown) => value === undefined || value === null || value === '';
  if (empty(before) && empty(after)) return true;
  if (Object.is(before, after)) return true;
  return stable(before) === stable(after);
}

function show(field: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'string' && (field === 'start' || field === 'date' || field.endsWith('Start') || field.endsWith('End') || field === 'asOf')) {
    return formatShort(value);
  }
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  return stable(value);
}

function matchAll<T>(before: Bag<T>[], after: Bag<T>[]): {
  pairs: { before: T; after: T; matchedBy: 'id' | 'name'; beforeId: string; afterId: string }[];
  removed: T[];
  added: T[];
} {
  const beforeById = new Map(before.map((item) => [item.id, item]));
  const afterIds = new Set(after.map((item) => item.id));
  const used = new Set<string>();
  const pairs: { before: T; after: T; matchedBy: 'id' | 'name'; beforeId: string; afterId: string }[] = [];
  const unmatchedAfter: Bag<T>[] = [];
  for (const item of after) {
    const hit = beforeById.get(item.id);
    if (hit && !used.has(hit.id)) {
      used.add(hit.id);
      pairs.push({ before: hit.value, after: item.value, matchedBy: 'id', beforeId: hit.id, afterId: item.id });
    } else unmatchedAfter.push(item);
  }
  const unmatchedBefore = before.filter((item) => !used.has(item.id));
  const beforeKeys = group(unmatchedBefore);
  const afterKeys = group(unmatchedAfter);
  const addedBags: Bag<T>[] = [];
  for (const item of unmatchedAfter) {
    const left = beforeKeys.get(item.key) ?? [];
    const right = afterKeys.get(item.key) ?? [];
    const candidate = left[0];
    if (candidate && left.length === 1 && right.length === 1 && !used.has(candidate.id) && !afterIds.has(candidate.id)) {
      used.add(candidate.id);
      pairs.push({ before: candidate.value, after: item.value, matchedBy: 'name', beforeId: candidate.id, afterId: item.id });
    } else addedBags.push(item);
  }
  return {
    pairs,
    removed: unmatchedBefore.filter((item) => !used.has(item.id)).map((item) => item.value),
    added: addedBags.map((item) => item.value),
  };
}

function group<T>(items: Bag<T>[]): Map<string, Bag<T>[]> {
  const map = new Map<string, Bag<T>[]>();
  for (const item of items) {
    const list = map.get(item.key) ?? [];
    list.push(item);
    map.set(item.key, list);
  }
  return map;
}

interface LocatedTask {
  task: Task;
  project: Project;
  taskOrder: TaskOrder;
}

interface LocatedProject {
  project: Project;
  taskOrder: TaskOrder;
}

interface LocatedDeliverable {
  deliverable: Deliverable;
  project: Project;
  taskOrder: TaskOrder;
}

function tasksOf(program: Program): Bag<LocatedTask>[] {
  const bags: Bag<LocatedTask>[] = [];
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        bags.push({
          id: task.id,
          key: `${norm(taskOrder.number)}|${norm(project.name)}|${norm(task.name)}`,
          value: { task, project, taskOrder },
        });
      }
    }
  }
  return bags;
}

function projectsOf(program: Program): Bag<LocatedProject>[] {
  return program.taskOrders.flatMap((taskOrder) =>
    taskOrder.projects.map((project) => ({
      id: project.id,
      key: `${norm(taskOrder.number)}|${norm(project.name)}`,
      value: { project, taskOrder },
    })),
  );
}

function deliverablesOf(program: Program): Bag<LocatedDeliverable>[] {
  const bags: Bag<LocatedDeliverable>[] = [];
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const deliverable of project.deliverables) {
        bags.push({
          id: deliverable.id,
          key: `${norm(taskOrder.number)}|${norm(project.name)}|${norm(deliverable.name)}`,
          value: { deliverable, project, taskOrder },
        });
      }
    }
  }
  return bags;
}

function ordersOf(program: Program): Bag<TaskOrder>[] {
  return program.taskOrders.map((taskOrder) => ({
    id: taskOrder.id,
    key: `${norm(taskOrder.number)}|${norm(taskOrder.title)}`,
    value: taskOrder,
  }));
}

function peopleOf(program: Program): Bag<Person>[] {
  return program.people.map((person) => ({ id: person.id, key: norm(person.name), value: person }));
}

function rulesOf(program: Program): Bag<PlanRule>[] {
  return (program.rules ?? []).map((rule) => ({ id: rule.id, key: norm(rule.text), value: rule }));
}

function categoriesOf(program: Program): Bag<LaborCategory>[] {
  return program.laborCategories.map((category) => ({ id: category.id, key: norm(category.name), value: category }));
}

function templatesOf(program: Program): Bag<TaskTemplate>[] {
  return program.templates.map((template) => ({ id: template.id, key: norm(template.name), value: template }));
}

function presetsOf(program: Program): Bag<ProjectPreset>[] {
  return (program.presets ?? []).map((preset) => ({ id: preset.id, key: norm(preset.name), value: preset }));
}

/** Rewrite name-matched ids in `after` so impact helpers can compare by id. */
export function alignPlan(before: Program, after: Program): { aligned: Program; matchedByName: number; nameMatched: Set<string> } {
  const maps = new Map<string, string>();
  let matchedByName = 0;
  const nameMatched = new Set<string>();
  const take = (pairs: { matchedBy: 'id' | 'name'; beforeId: string; afterId: string }[]) => {
    for (const pair of pairs) {
      if (pair.matchedBy !== 'name' || pair.beforeId === pair.afterId) continue;
      maps.set(pair.afterId, pair.beforeId);
      nameMatched.add(pair.beforeId);
      matchedByName += 1;
    }
  };
  take(matchAll(ordersOf(before), ordersOf(after)).pairs);
  take(matchAll(projectsOf(before), projectsOf(after)).pairs);
  take(matchAll(tasksOf(before), tasksOf(after)).pairs);
  take(matchAll(deliverablesOf(before), deliverablesOf(after)).pairs);
  take(matchAll(peopleOf(before), peopleOf(after)).pairs);
  take(matchAll(rulesOf(before), rulesOf(after)).pairs);
  take(matchAll(categoriesOf(before), categoriesOf(after)).pairs);
  take(matchAll(templatesOf(before), templatesOf(after)).pairs);
  take(matchAll(presetsOf(before), presetsOf(after)).pairs);
  const aligned = structuredClone(after);
  const mapId = (id: string) => maps.get(id) ?? id;
  aligned.id = mapId(aligned.id);
  for (const category of aligned.laborCategories) category.id = mapId(category.id);
  for (const person of aligned.people) {
    person.id = mapId(person.id);
    person.laborCategoryId = mapId(person.laborCategoryId);
  }
  for (const rule of aligned.rules ?? []) {
    rule.id = mapId(rule.id);
    if (rule.scope?.kind === 'person') rule.scope.personId = mapId(rule.scope.personId);
    if (rule.scope?.kind === 'project') rule.scope.projectId = mapId(rule.scope.projectId);
    if (rule.scope?.kind === 'taskOrder') rule.scope.taskOrderId = mapId(rule.scope.taskOrderId);
  }
  for (const template of aligned.templates) {
    template.id = mapId(template.id);
    for (const step of template.steps) step.laborCategoryId = mapId(step.laborCategoryId);
  }
  for (const preset of aligned.presets ?? []) preset.id = mapId(preset.id);
  for (const taskOrder of aligned.taskOrders) {
    taskOrder.id = mapId(taskOrder.id);
    for (const project of taskOrder.projects) {
      project.id = mapId(project.id);
      for (const task of project.tasks) {
        task.id = mapId(task.id);
        task.laborCategoryId = mapId(task.laborCategoryId);
        for (const assignment of task.assignments) assignment.personId = mapId(assignment.personId);
        for (const dependency of task.dependencies) dependency.predecessorId = mapId(dependency.predecessorId);
      }
      for (const deliverable of project.deliverables) {
        deliverable.id = mapId(deliverable.id);
        if (deliverable.linkedTaskId) deliverable.linkedTaskId = mapId(deliverable.linkedTaskId);
      }
    }
  }
  return { aligned, matchedByName, nameMatched };
}

function pushChange(changes: PlanChange[], change: PlanChange) {
  changes.push(change);
}

function fieldChanges(
  changes: PlanChange[],
  input: {
    entity: PlanChange['entity'];
    id: string;
    name: string;
    matchedBy: 'id' | 'name';
    taskOrderNumber?: string;
    projectName?: string;
    before: object;
    after: object;
    keys: string[];
  },
) {
  const left = input.before as Record<string, unknown>;
  const right = input.after as Record<string, unknown>;
  for (const key of input.keys) {
    if (same(left[key], right[key])) continue;
    pushChange(changes, {
      id: `${input.entity}:${input.id}:${key}`,
      entity: input.entity,
      status: 'changed',
      entityId: input.id,
      name: input.name,
      taskOrderNumber: input.taskOrderNumber,
      projectName: input.projectName,
      field: key,
      before: show(key, left[key]),
      after: show(key, right[key]),
      matchedBy: input.matchedBy,
    });
  }
}

export function diffPlans(before: Program, after: Program): { changes: PlanChange[]; matchedByName: number; aligned: Program } {
  const { aligned, matchedByName, nameMatched } = alignPlan(before, after);
  const changes: PlanChange[] = [];
  const by = (id: string): 'id' | 'name' => (nameMatched.has(id) ? 'name' : 'id');

  if (!same(before.name, aligned.name) || !same(before.summary, aligned.summary)) {
    fieldChanges(changes, {
      entity: 'program',
      id: before.id,
      name: before.name,
      matchedBy: 'id',
      before,
      after: aligned,
      keys: ['name', 'summary'],
    });
  }

  const categories = matchAll(categoriesOf(before), categoriesOf(aligned));
  for (const category of categories.removed) {
    pushChange(changes, { id: `labor-category:${category.id}:removed`, entity: 'labor-category', status: 'removed', entityId: category.id, name: category.name, matchedBy: 'none' });
  }
  for (const category of categories.added) {
    pushChange(changes, { id: `labor-category:${category.id}:added`, entity: 'labor-category', status: 'added', entityId: category.id, name: category.name, matchedBy: 'none' });
  }
  for (const pair of categories.pairs) {
    fieldChanges(changes, {
      entity: 'labor-category',
      id: pair.before.id,
      name: pair.after.name,
      matchedBy: by(pair.before.id),
      before: pair.before,
      after: pair.after,
      keys: ['name', 'color'],
    });
  }

  const people = matchAll(peopleOf(before), peopleOf(aligned));
  for (const person of people.removed) {
    pushChange(changes, { id: `person:${person.id}:removed`, entity: 'person', status: 'removed', entityId: person.id, name: person.name, matchedBy: 'none' });
  }
  for (const person of people.added) {
    pushChange(changes, { id: `person:${person.id}:added`, entity: 'person', status: 'added', entityId: person.id, name: person.name, matchedBy: 'none' });
  }
  for (const pair of people.pairs) {
    fieldChanges(changes, {
      entity: 'person',
      id: pair.before.id,
      name: pair.after.name,
      matchedBy: by(pair.before.id),
      before: pair.before,
      after: pair.after,
      keys: ['name', 'laborCategoryId', 'weeklyCapacityHours', 'dailyCapacityHours', 'hourlyRate', 'notes'],
    });
  }

  const rules = matchAll(rulesOf(before), rulesOf(aligned));
  for (const rule of rules.removed) {
    pushChange(changes, { id: `rule:${rule.id}:removed`, entity: 'rule', status: 'removed', entityId: rule.id, name: rule.text, matchedBy: 'none' });
  }
  for (const rule of rules.added) {
    pushChange(changes, { id: `rule:${rule.id}:added`, entity: 'rule', status: 'added', entityId: rule.id, name: rule.text, matchedBy: 'none' });
  }
  for (const pair of rules.pairs) {
    fieldChanges(changes, {
      entity: 'rule',
      id: pair.before.id,
      name: pair.after.text,
      matchedBy: by(pair.before.id),
      before: pair.before,
      after: pair.after,
      keys: ['text', 'enabled', 'scope', 'check'],
    });
  }

  diffNamed(changes, 'template', matchAll(templatesOf(before), templatesOf(aligned)), (item) => item.name, (item) => item.id, nameMatched);
  diffNamed(changes, 'preset', matchAll(presetsOf(before), presetsOf(aligned)), (item) => item.name, (item) => item.id, nameMatched);

  const orders = matchAll(ordersOf(before), ordersOf(aligned));
  for (const taskOrder of orders.removed) {
    pushChange(changes, { id: `task-order:${taskOrder.id}:removed`, entity: 'task-order', status: 'removed', entityId: taskOrder.id, name: taskOrder.number, taskOrderNumber: taskOrder.number, matchedBy: 'none' });
  }
  for (const taskOrder of orders.added) {
    pushChange(changes, { id: `task-order:${taskOrder.id}:added`, entity: 'task-order', status: 'added', entityId: taskOrder.id, name: taskOrder.number, taskOrderNumber: taskOrder.number, matchedBy: 'none' });
  }
  for (const pair of orders.pairs) {
    fieldChanges(changes, {
      entity: 'task-order',
      id: pair.before.id,
      name: pair.after.number,
      matchedBy: by(pair.before.id),
      taskOrderNumber: pair.after.number,
      before: pair.before,
      after: pair.after,
      keys: ['number', 'title', 'pws', 'ceilingHours', 'fundedHours', 'popStart', 'popEnd', 'funds'],
    });
  }

  const projects = matchAll(projectsOf(before), projectsOf(aligned));
  for (const located of projects.removed) {
    pushChange(changes, {
      id: `project:${located.project.id}:removed`,
      entity: 'project',
      status: 'removed',
      entityId: located.project.id,
      name: located.project.name,
      taskOrderNumber: located.taskOrder.number,
      projectName: located.project.name,
      matchedBy: 'none',
    });
  }
  for (const located of projects.added) {
    pushChange(changes, {
      id: `project:${located.project.id}:added`,
      entity: 'project',
      status: 'added',
      entityId: located.project.id,
      name: located.project.name,
      taskOrderNumber: located.taskOrder.number,
      projectName: located.project.name,
      matchedBy: 'none',
    });
  }
  for (const pair of projects.pairs) {
    fieldChanges(changes, {
      entity: 'project',
      id: pair.before.project.id,
      name: pair.after.project.name,
      matchedBy: by(pair.before.project.id),
      taskOrderNumber: pair.after.taskOrder.number,
      projectName: pair.after.project.name,
      before: pair.before.project,
      after: pair.after.project,
      keys: ['name', 'code', 'summary', 'popStart', 'popEnd', 'ceilingHours', 'fundedHours'],
    });
  }

  const taskMatch = matchAll(tasksOf(before), tasksOf(aligned));
  for (const located of taskMatch.removed) {
    pushChange(changes, taskRow(located, 'removed'));
  }
  for (const located of taskMatch.added) {
    pushChange(changes, taskRow(located, 'added'));
  }
  for (const pair of taskMatch.pairs) {
    fieldChanges(changes, {
      entity: 'task',
      id: pair.before.task.id,
      name: pair.after.task.name,
      matchedBy: by(pair.before.task.id),
      taskOrderNumber: pair.after.taskOrder.number,
      projectName: pair.after.project.name,
      before: pair.before.task,
      after: pair.after.task,
      keys: ['name', 'laborCategoryId', 'start', 'durationDays', 'hours', 'cycle', 'notes'],
    });
    diffAssignments(changes, pair.before, pair.after, by(pair.before.task.id));
    diffDependencies(changes, pair.before, pair.after, by(pair.before.task.id));
    if (pair.before.project.id !== pair.after.project.id) {
      pushChange(changes, {
        id: `task:${pair.before.task.id}:project`,
        entity: 'task',
        status: 'changed',
        entityId: pair.before.task.id,
        name: pair.after.task.name,
        taskOrderNumber: pair.after.taskOrder.number,
        projectName: pair.after.project.name,
        field: 'project',
        before: pair.before.project.name,
        after: pair.after.project.name,
        matchedBy: by(pair.before.task.id),
      });
    }
  }

  const deliverables = matchAll(deliverablesOf(before), deliverablesOf(aligned));
  for (const located of deliverables.removed) pushChange(changes, deliverableRow(located, 'removed'));
  for (const located of deliverables.added) pushChange(changes, deliverableRow(located, 'added'));
  for (const pair of deliverables.pairs) {
    fieldChanges(changes, {
      entity: 'deliverable',
      id: pair.before.deliverable.id,
      name: pair.after.deliverable.name,
      matchedBy: by(pair.before.deliverable.id),
      taskOrderNumber: pair.after.taskOrder.number,
      projectName: pair.after.project.name,
      before: pair.before.deliverable,
      after: pair.after.deliverable,
      keys: ['name', 'date', 'linkedTaskId'],
    });
  }

  return { changes, matchedByName, aligned };
}

function diffNamed<T extends { id: string }>(
  changes: PlanChange[],
  entity: 'template' | 'preset',
  matched: ReturnType<typeof matchAll<T>>,
  nameOf: (item: T) => string,
  idOf: (item: T) => string,
  nameMatched: Set<string>,
) {
  for (const item of matched.removed) {
    pushChange(changes, { id: `${entity}:${idOf(item)}:removed`, entity, status: 'removed', entityId: idOf(item), name: nameOf(item), matchedBy: 'none' });
  }
  for (const item of matched.added) {
    pushChange(changes, { id: `${entity}:${idOf(item)}:added`, entity, status: 'added', entityId: idOf(item), name: nameOf(item), matchedBy: 'none' });
  }
  for (const pair of matched.pairs) {
    if (same(pair.before, pair.after)) continue;
    pushChange(changes, {
      id: `${entity}:${pair.beforeId}:changed`,
      entity,
      status: 'changed',
      entityId: pair.beforeId,
      name: nameOf(pair.after),
      matchedBy: nameMatched.has(pair.beforeId) ? 'name' : pair.matchedBy,
      before: 'previous',
      after: 'updated',
    });
  }
}

function taskRow(located: LocatedTask, status: 'added' | 'removed'): PlanChange {
  return {
    id: `task:${located.task.id}:${status}`,
    entity: 'task',
    status,
    entityId: located.task.id,
    name: located.task.name,
    taskOrderNumber: located.taskOrder.number,
    projectName: located.project.name,
    matchedBy: 'none',
  };
}

function deliverableRow(located: LocatedDeliverable, status: 'added' | 'removed'): PlanChange {
  return {
    id: `deliverable:${located.deliverable.id}:${status}`,
    entity: 'deliverable',
    status,
    entityId: located.deliverable.id,
    name: located.deliverable.name,
    taskOrderNumber: located.taskOrder.number,
    projectName: located.project.name,
    matchedBy: 'none',
  };
}

function diffAssignments(
  changes: PlanChange[],
  before: LocatedTask,
  after: LocatedTask,
  matchedBy: 'id' | 'name',
) {
  const left = new Map(before.task.assignments.map((item) => [item.personId, item.hours]));
  const right = new Map(after.task.assignments.map((item) => [item.personId, item.hours]));
  const ids = new Set([...left.keys(), ...right.keys()]);
  for (const personId of ids) {
    const prev = left.get(personId);
    const next = right.get(personId);
    if (prev === undefined && next !== undefined) {
      pushChange(changes, assignmentRow(after, personId, 'added', undefined, next, matchedBy));
    } else if (prev !== undefined && next === undefined) {
      pushChange(changes, assignmentRow(after, personId, 'removed', prev, undefined, matchedBy));
    } else if (prev !== next) {
      pushChange(changes, assignmentRow(after, personId, 'changed', prev, next, matchedBy));
    }
  }
}

function assignmentRow(
  located: LocatedTask,
  personId: string,
  status: PlanChange['status'],
  before: number | undefined,
  after: number | undefined,
  matchedBy: 'id' | 'name',
): PlanChange {
  return {
    id: `assignment:${located.task.id}:${personId}:${status}`,
    entity: 'assignment',
    status,
    entityId: `${located.task.id}:${personId}`,
    name: `${located.task.name} assignment`,
    taskOrderNumber: located.taskOrder.number,
    projectName: located.project.name,
    field: 'hours',
    before: before === undefined ? '—' : String(before),
    after: after === undefined ? '—' : String(after),
    matchedBy,
  };
}

function diffDependencies(
  changes: PlanChange[],
  before: LocatedTask,
  after: LocatedTask,
  matchedBy: 'id' | 'name',
) {
  const key = (type: string, predecessorId: string) => `${type}:${predecessorId}`;
  const left = new Map(before.task.dependencies.map((item) => [key(item.type, item.predecessorId), item.lagDays]));
  const right = new Map(after.task.dependencies.map((item) => [key(item.type, item.predecessorId), item.lagDays]));
  const ids = new Set([...left.keys(), ...right.keys()]);
  for (const id of ids) {
    const prev = left.get(id);
    const next = right.get(id);
    const [type, predecessorId] = id.split(':');
    const name = `${after.task.name} ${type} ${predecessorId}`;
    if (prev === undefined) {
      pushChange(changes, dependencyRow(after, id, name, 'added', undefined, next, matchedBy));
    } else if (next === undefined) {
      pushChange(changes, dependencyRow(after, id, name, 'removed', prev, undefined, matchedBy));
    } else if (prev !== next) {
      pushChange(changes, dependencyRow(after, id, name, 'changed', prev, next, matchedBy));
    }
  }
}

function dependencyRow(
  located: LocatedTask,
  id: string,
  name: string,
  status: PlanChange['status'],
  before: number | undefined,
  after: number | undefined,
  matchedBy: 'id' | 'name',
): PlanChange {
  return {
    id: `dependency:${located.task.id}:${id}:${status}`,
    entity: 'dependency',
    status,
    entityId: `${located.task.id}:${id}`,
    name,
    taskOrderNumber: located.taskOrder.number,
    projectName: located.project.name,
    field: 'lagDays',
    before: before === undefined ? '—' : String(before),
    after: after === undefined ? '—' : String(after),
    matchedBy,
  };
}

function percentOf(part: number, whole: number): number {
  if (whole <= 0) return part > 0 ? Number.POSITIVE_INFINITY : 0;
  return (part / whole) * 100;
}

function ceilingRow(
  scope: 'task-order' | 'project',
  id: string,
  name: string,
  beforePlanned: number,
  afterPlanned: number,
  beforeCeiling: number,
  afterCeiling: number,
  beforeFunded: number,
  afterFunded: number,
  taskOrderNumber?: string,
): CeilingChange | null {
  const changed = Math.abs(beforePlanned - afterPlanned) > 0.05
    || Math.abs(beforeCeiling - afterCeiling) > 0.05
    || Math.abs(beforeFunded - afterFunded) > 0.05;
  if (!changed) return null;
  return {
    scope,
    id,
    name,
    taskOrderNumber,
    beforePlanned,
    afterPlanned,
    beforeCeiling,
    afterCeiling,
    beforeFunded,
    afterFunded,
    beforePercentOfCeiling: percentOf(beforePlanned, beforeCeiling),
    afterPercentOfCeiling: percentOf(afterPlanned, afterCeiling),
    beforePercentOfFunded: percentOf(beforePlanned, beforeFunded),
    afterPercentOfFunded: percentOf(afterPlanned, afterFunded),
  };
}

function cycleKey(ids: string[]): string {
  return [...ids].sort().join('|');
}

export function comparePlans(before: Program, after: Program, action = 'Compare'): PlanComparison {
  const diff = diffPlans(before, after);
  const aligned = diff.aligned;
  const beforeCycles = new Set(findCycles(allTasks(before)).map(cycleKey));
  const afterCycles = findCycles(allTasks(aligned)).filter((cycle) => !beforeCycles.has(cycleKey(cycle)));
  const changedStarts = new Set(
    diff.changes.filter((change) => change.entity === 'task' && change.field === 'start').map((change) => change.entityId),
  );
  const taskById = new Map(allTasks(aligned).map((task) => [task.id, task]));
  const directIds = new Set(
    [...changedStarts].filter((id) => {
      const task = taskById.get(id);
      return !task || !task.dependencies.some((dependency) => changedStarts.has(dependency.predecessorId));
    }),
  );
  const impact = analyzeImpact(before, aligned, action, directIds, new Map(), true, afterCycles);
  const weeks = [...new Set([...timelineWeeks(before), ...timelineWeeks(aligned)])].sort();
  const beforeLoad = personWeekLoads(before, weeks);
  const afterLoad = personWeekLoads(aligned, weeks);
  const people = new Map<string, { name: string; beforeCapacity: number; afterCapacity: number }>();
  for (const person of before.people) people.set(person.id, { name: person.name, beforeCapacity: person.weeklyCapacityHours, afterCapacity: person.weeklyCapacityHours });
  for (const person of aligned.people) {
    const prev = people.get(person.id);
    people.set(person.id, {
      name: person.name,
      beforeCapacity: prev?.beforeCapacity ?? person.weeklyCapacityHours,
      afterCapacity: person.weeklyCapacityHours,
    });
  }
  const loadChanges: LoadChange[] = [];
  for (const [personId, person] of people) {
    const seen = new Set<string>();
    const left = beforeLoad.get(personId);
    const right = afterLoad.get(personId);
    if (left) for (const week of left.keys()) seen.add(week);
    if (right) for (const week of right.keys()) seen.add(week);
    for (const week of [...seen].sort()) {
      const beforeHours = left?.get(week)?.hours ?? 0;
      const afterHours = right?.get(week)?.hours ?? 0;
      if (Math.abs(beforeHours - afterHours) <= 0.05) continue;
      loadChanges.push({
        personId,
        personName: person.name,
        weekStart: week,
        beforeHours,
        afterHours,
        beforePercent: loadPercent(beforeHours, person.beforeCapacity),
        afterPercent: loadPercent(afterHours, person.afterCapacity),
        capacity: person.afterCapacity,
      });
    }
  }

  const ceilings: CeilingChange[] = [];
  const beforeOrders = new Map(before.taskOrders.map((item) => [item.id, item]));
  const afterOrders = new Map(aligned.taskOrders.map((item) => [item.id, item]));
  for (const id of new Set([...beforeOrders.keys(), ...afterOrders.keys()])) {
    const prev = beforeOrders.get(id);
    const next = afterOrders.get(id);
    const row = ceilingRow(
      'task-order',
      id,
      next?.number ?? prev?.number ?? id,
      prev ? plannedHours(prev.projects.flatMap((project) => project.tasks)) : 0,
      next ? plannedHours(next.projects.flatMap((project) => project.tasks)) : 0,
      prev?.ceilingHours ?? 0,
      next?.ceilingHours ?? 0,
      prev?.fundedHours ?? 0,
      next?.fundedHours ?? 0,
      next?.number ?? prev?.number,
    );
    if (row) ceilings.push(row);
    const beforeProjects = new Map((prev?.projects ?? []).map((project) => [project.id, project]));
    const afterProjects = new Map((next?.projects ?? []).map((project) => [project.id, project]));
    for (const projectId of new Set([...beforeProjects.keys(), ...afterProjects.keys()])) {
      const beforeProject = beforeProjects.get(projectId);
      const afterProject = afterProjects.get(projectId);
      const projectRow = ceilingRow(
        'project',
        projectId,
        afterProject?.name ?? beforeProject?.name ?? projectId,
        beforeProject ? plannedHours(beforeProject.tasks) : 0,
        afterProject ? plannedHours(afterProject.tasks) : 0,
        beforeProject?.ceilingHours ?? 0,
        afterProject?.ceilingHours ?? 0,
        beforeProject?.fundedHours ?? 0,
        afterProject?.fundedHours ?? 0,
        next?.number ?? prev?.number,
      );
      if (projectRow) ceilings.push(projectRow);
    }
  }

  const dependencyEffects: DependencyEffect[] = diff.changes
    .filter((change) => change.entity === 'dependency')
    .map((change) => ({
      kind: change.status,
      text: `${change.name}: ${change.before ?? '—'} → ${change.after ?? '—'}`,
    }));
  for (const move of impact.moves) {
    if (move.direct) continue;
    dependencyEffects.push({
      kind: 'shifted',
      text: `${move.name} moved from ${formatShort(move.from)} to ${formatShort(move.to)} with a predecessor.`,
    });
  }
  for (const cycle of afterCycles) {
    dependencyEffects.push({ kind: 'cycle', text: `Dependency cycle: ${cycle.join(', ')}` });
  }

  return {
    changes: diff.changes,
    matchedByName: diff.matchedByName,
    scheduleShifts: { tasks: impact.moves, deliverables: impact.deliverableMoves },
    dependencyEffects,
    popOverruns: impact.warnings.filter((warning) => warning.kind === 'outside-pop'),
    ceilings,
    loadChanges,
    funds: impact.funds,
    warnings: impact.warnings,
  };
}

export function groupChanges(changes: PlanChange[]): { title: string; changes: PlanChange[] }[] {
  const groups = new Map<string, PlanChange[]>();
  for (const change of changes) {
    const title = change.taskOrderNumber
      ? change.projectName ? `${change.taskOrderNumber} · ${change.projectName}` : change.taskOrderNumber
      : change.entity === 'person' || change.entity === 'labor-category'
        ? 'People'
        : change.entity === 'template' || change.entity === 'preset'
          ? 'Templates and presets'
          : 'Plan';
    const list = groups.get(title) ?? [];
    list.push(change);
    groups.set(title, list);
  }
  return [...groups.entries()].map(([title, items]) => ({ title, changes: items }));
}
