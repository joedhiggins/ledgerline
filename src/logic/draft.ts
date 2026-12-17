/**
 * DRAFTS (issues #10 and #11).
 *
 * A draft is a named change set on top of a snapshot of the committed plan.
 * `edits` are structured operations a person or a later programmatic caller
 * can append. They are validated by applying them, then stored as the minimal
 * patch from the snapshot to the resulting plan (one field, add, or remove
 * per edit). The Gantt shows that result. Apply writes it onto the committed
 * plan. Discard throws the change set away.
 *
 * Small drafts open a compact accept/reject list. A pure date slide — every
 * edit only moves a task start or a deliverable date — counts as one change,
 * so one drag stays compact however many bars follow. Any other edit counts
 * with its weight (a whole project or task order counts its tasks). More than
 * SMALL_DRAFT_MAX_CHANGES collapsed changes is a large draft and opens the
 * full plan compare. The user can open that compare for any draft.
 */

import { formatShort } from './dates';
import { uid } from './format';
import type { PlanRule, PlanRuleLoadCheck, PlanRuleScope } from './plan-rules';
import { findDeliverable, findPerson, findProject, findTask, findTaskOrder, personName } from './tree';
import { SCHEMA_VERSION, type Assignment, type Dependency, type Deliverable, type LaborCategory, type Person, type Program, type Project, type ProjectPreset, type Task, type TaskCycle, type TaskOrder, type TaskOrderFunds, type TaskTemplate } from '../types';

/** Collapsed changes at or below this use the compact review. */
export const SMALL_DRAFT_MAX_CHANGES = 8;

export interface TaskFieldPatch {
  name?: string;
  laborCategoryId?: string;
  start?: string;
  durationDays?: number;
  hours?: number;
  assignments?: Assignment[];
  dependencies?: Dependency[];
  cycle?: TaskCycle | null;
  notes?: string | null;
}

export interface ProjectFieldPatch {
  name?: string;
  code?: string;
  summary?: string;
  popStart?: string;
  popEnd?: string;
  ceilingHours?: number;
  fundedHours?: number;
}

export interface TaskOrderFieldPatch {
  number?: string;
  title?: string;
  pws?: string;
  ceilingHours?: number;
  fundedHours?: number;
  popStart?: string;
  popEnd?: string;
  funds?: TaskOrderFunds | null;
}

export interface PersonFieldPatch {
  name?: string;
  laborCategoryId?: string;
  weeklyCapacityHours?: number;
  dailyCapacityHours?: number | null;
  hourlyRate?: number | null;
  notes?: string | null;
}

export interface RuleFieldPatch {
  text?: string;
  enabled?: boolean;
  scope?: PlanRuleScope | null;
  check?: PlanRuleLoadCheck | null;
}

export type DraftEdit =
  | { id: string; op: 'set-program-fields'; fields: { name?: string; summary?: string } }
  | { id: string; op: 'upsert-labor-category'; category: LaborCategory }
  | { id: string; op: 'remove-labor-category'; categoryId: string }
  | { id: string; op: 'set-labor-category-fields'; categoryId: string; fields: { name?: string; color?: string } }
  | { id: string; op: 'upsert-person'; person: Person }
  | { id: string; op: 'remove-person'; personId: string }
  | { id: string; op: 'set-person-fields'; personId: string; fields: PersonFieldPatch }
  | { id: string; op: 'upsert-rule'; rule: PlanRule }
  | { id: string; op: 'remove-rule'; ruleId: string }
  | { id: string; op: 'set-rule-fields'; ruleId: string; fields: RuleFieldPatch }
  | { id: string; op: 'reorder-rules'; ruleIds: string[] }
  | { id: string; op: 'upsert-template'; template: TaskTemplate }
  | { id: string; op: 'remove-template'; templateId: string }
  | { id: string; op: 'upsert-preset'; preset: ProjectPreset }
  | { id: string; op: 'remove-preset'; presetId: string }
  | { id: string; op: 'upsert-task-order'; taskOrder: TaskOrder }
  | { id: string; op: 'remove-task-order'; taskOrderId: string }
  | { id: string; op: 'set-task-order-fields'; taskOrderId: string; fields: TaskOrderFieldPatch }
  | { id: string; op: 'upsert-project'; taskOrderId: string; project: Project }
  | { id: string; op: 'remove-project'; projectId: string }
  | { id: string; op: 'set-project-fields'; projectId: string; fields: ProjectFieldPatch }
  | { id: string; op: 'upsert-task'; projectId: string; task: Task }
  | { id: string; op: 'remove-task'; taskId: string }
  | { id: string; op: 'set-task-fields'; taskId: string; fields: TaskFieldPatch }
  | { id: string; op: 'upsert-deliverable'; projectId: string; deliverable: Deliverable }
  | { id: string; op: 'remove-deliverable'; deliverableId: string }
  | { id: string; op: 'set-deliverable-fields'; deliverableId: string; fields: { name?: string; date?: string; linkedTaskId?: string | null } }
  | { id: string; op: 'reorder-labor-categories'; categoryIds: string[] }
  | { id: string; op: 'reorder-people'; personIds: string[] }
  | { id: string; op: 'reorder-templates'; templateIds: string[] }
  | { id: string; op: 'reorder-presets'; presetIds: string[] }
  | { id: string; op: 'reorder-task-orders'; taskOrderIds: string[] }
  | { id: string; op: 'reorder-projects'; taskOrderId: string; projectIds: string[] }
  | { id: string; op: 'reorder-tasks'; projectId: string; taskIds: string[] }
  | { id: string; op: 'reorder-deliverables'; projectId: string; deliverableIds: string[] };

export interface PlanDraft {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** Committed plan this change set was built on. No nested drafts. */
  base: Program;
  edits: DraftEdit[];
}

export type DraftApplyResult =
  | { ok: true; program: Program; skipped: string[] }
  | { ok: false; errors: string[] };

export interface DraftChangeView {
  id: string;
  summary: string;
  detail: string;
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Plan body without draft envelope fields. Safe to store as a draft base. */
export function stripPlanEnvelope(program: Program): Program {
  const clone = structuredClone(program);
  delete clone.planId;
  delete clone.drafts;
  delete clone.activeDraftId;
  clone.schemaVersion = SCHEMA_VERSION;
  return clone;
}

export function planFingerprint(program: Program): string {
  return stableStringify(stripPlanEnvelope(program));
}

export function planFile(committed: Program, drafts: PlanDraft[], activeDraftId?: string | null): Program {
  const next = stripPlanEnvelope(committed);
  if (drafts.length > 0) next.drafts = drafts.map((draft) => structuredClone(draft));
  if (activeDraftId) next.activeDraftId = activeDraftId;
  return next;
}

export function draftIsStale(draft: PlanDraft, committed: Program): boolean {
  return planFingerprint(draft.base) !== planFingerprint(committed);
}

export function isDateSlideEdit(edit: DraftEdit): boolean {
  if (edit.op === 'set-task-fields') return Object.keys(edit.fields).length === 1 && Object.hasOwn(edit.fields, 'start');
  if (edit.op === 'set-deliverable-fields') return Object.keys(edit.fields).length === 1 && Object.hasOwn(edit.fields, 'date');
  return false;
}

function treeWeight(taskOrder: TaskOrder): number {
  return 1 + taskOrder.projects.reduce((sum, project) => sum + 1 + project.tasks.length + project.deliverables.length, 0);
}

function editWeight(draft: PlanDraft, edit: DraftEdit): number {
  switch (edit.op) {
    case 'upsert-task-order':
      return treeWeight(edit.taskOrder);
    case 'remove-task-order': {
      const taskOrder = findTaskOrder(draft.base, edit.taskOrderId);
      return taskOrder ? treeWeight(taskOrder) : 1;
    }
    case 'upsert-project':
      return 1 + edit.project.tasks.length + edit.project.deliverables.length;
    case 'remove-project': {
      const located = findProject(draft.base, edit.projectId);
      return located ? 1 + located.project.tasks.length + located.project.deliverables.length : 1;
    }
    case 'upsert-template':
      return Math.max(1, edit.template.steps.length);
    case 'remove-template':
      return Math.max(1, draft.base.templates.find((item) => item.id === edit.templateId)?.steps.length ?? 1);
    case 'upsert-preset':
      return Math.max(1, edit.preset.tasks.length);
    case 'remove-preset':
      return Math.max(1, draft.base.presets?.find((item) => item.id === edit.presetId)?.tasks.length ?? 1);
    default:
      return 1;
  }
}

/** Date slides collapse to 1. Container adds and removes count their tasks. */
export function collapsedChangeCount(draft: PlanDraft): number {
  const slides = draft.edits.filter(isDateSlideEdit);
  const rest = draft.edits.filter((edit) => !isDateSlideEdit(edit));
  const restWeight = rest.reduce((sum, edit) => sum + editWeight(draft, edit), 0);
  if (rest.length === 0) return slides.length > 0 ? 1 : 0;
  return restWeight + (slides.length > 0 ? 1 : 0);
}

export function draftReviewTier(draft: PlanDraft): 'small' | 'large' {
  return collapsedChangeCount(draft) <= SMALL_DRAFT_MAX_CHANGES ? 'small' : 'large';
}

export interface DraftReviewRow {
  /** Edits this row accepts or rejects together. A date slide is one row. */
  ids: string[];
  summary: string;
  detail: string;
}

/** A pure date slide is one review change. Other edits stay one row each. */
export function draftReviewRows(draft: PlanDraft): DraftReviewRow[] {
  const slides = draft.edits.filter(isDateSlideEdit);
  const rest = draft.edits.filter((edit) => !isDateSlideEdit(edit));
  const rows: DraftReviewRow[] = [];
  if (slides.length > 0) {
    const described = slides.map((edit) => describeDraftEdit(draft, edit));
    rows.push({
      ids: slides.map((edit) => edit.id),
      summary: slides.length === 1 ? described[0]!.summary : `Date slide · ${slides.length} dates`,
      detail: described.map((item) => `${item.summary}: ${item.detail}`).join('\n'),
    });
  }
  for (const edit of rest) {
    const described = describeDraftEdit(draft, edit);
    rows.push({ ids: [edit.id], summary: described.summary, detail: described.detail });
  }
  return rows;
}

function sameValue(before: unknown, after: unknown): boolean {
  const empty = (value: unknown) => value === undefined || value === null || value === '';
  if (empty(before) && empty(after)) return true;
  if (before === after) return true;
  if (typeof before === 'number' && typeof after === 'number') return Object.is(before, after);
  return stableStringify(before) === stableStringify(after);
}

function reorderEdit(before: string[], after: string[], build: () => DraftEdit): DraftEdit | null {
  if (before.length !== after.length) return null;
  if (before.join('\0') === after.join('\0')) return null;
  const beforeSet = new Set(before);
  if (after.some((id) => !beforeSet.has(id))) return null;
  return build();
}

export function editsFromPlans(basePlan: Program, workingPlan: Program): DraftEdit[] {
  const base = stripPlanEnvelope(basePlan);
  const working = stripPlanEnvelope(workingPlan);
  const edits: DraftEdit[] = [];

  if (base.name !== working.name || base.summary !== working.summary) {
    const fields: { name?: string; summary?: string } = {};
    if (base.name !== working.name) fields.name = working.name;
    if (base.summary !== working.summary) fields.summary = working.summary;
    for (const key of Object.keys(fields) as ('name' | 'summary')[]) {
      edits.push({ id: `set-program-fields:program:${key}`, op: 'set-program-fields', fields: { [key]: fields[key] } });
    }
  }

  const removedOrders = new Set(base.taskOrders.filter((item) => !working.taskOrders.some((next) => next.id === item.id)).map((item) => item.id));
  const addedOrders = new Set(working.taskOrders.filter((item) => !base.taskOrders.some((prev) => prev.id === item.id)).map((item) => item.id));
  for (const id of removedOrders) edits.push({ id: `remove-task-order:${id}`, op: 'remove-task-order', taskOrderId: id });
  for (const taskOrder of working.taskOrders) {
    if (!addedOrders.has(taskOrder.id)) continue;
    edits.push({ id: `upsert-task-order:${taskOrder.id}`, op: 'upsert-task-order', taskOrder: structuredClone(taskOrder) });
  }

  const movedProjects = new Set<string>();
  for (const taskOrder of base.taskOrders) {
    if (removedOrders.has(taskOrder.id)) continue;
    for (const project of taskOrder.projects) {
      const next = findProject(working, project.id);
      if (!next) {
        edits.push({ id: `remove-project:${project.id}`, op: 'remove-project', projectId: project.id });
      } else if (next.taskOrder.id !== taskOrder.id && !addedOrders.has(next.taskOrder.id)) {
        movedProjects.add(project.id);
        edits.push({ id: `remove-project:${project.id}`, op: 'remove-project', projectId: project.id });
        edits.push({
          id: `upsert-project:${project.id}`,
          op: 'upsert-project',
          taskOrderId: next.taskOrder.id,
          project: structuredClone(next.project),
        });
      }
    }
  }
  for (const taskOrder of working.taskOrders) {
    if (addedOrders.has(taskOrder.id)) continue;
    for (const project of taskOrder.projects) {
      if (movedProjects.has(project.id)) continue;
      if (!findProject(base, project.id)) {
        edits.push({
          id: `upsert-project:${project.id}`,
          op: 'upsert-project',
          taskOrderId: taskOrder.id,
          project: structuredClone(project),
        });
      }
    }
  }

  const structuralProjects = new Set<string>(movedProjects);
  for (const edit of edits) {
    if (edit.op === 'remove-project') structuralProjects.add(edit.projectId);
    if (edit.op === 'upsert-project') structuralProjects.add(edit.project.id);
  }

  for (const taskOrder of working.taskOrders) {
    if (addedOrders.has(taskOrder.id)) continue;
    const prev = findTaskOrder(base, taskOrder.id);
    if (!prev) continue;
    pushTaskOrderFields(edits, prev, taskOrder);
    for (const project of taskOrder.projects) {
      if (structuralProjects.has(project.id)) continue;
      const previous = prev.projects.find((item) => item.id === project.id);
      if (!previous) continue;
      pushProjectFields(edits, previous, project);
      pushTaskEdits(edits, previous, project);
      pushDeliverableEdits(edits, previous, project);
      const taskOrderEdit = reorderEdit(previous.tasks.map((item) => item.id), project.tasks.map((item) => item.id), () => ({
        id: `reorder-tasks:${project.id}`,
        op: 'reorder-tasks',
        projectId: project.id,
        taskIds: project.tasks.map((item) => item.id),
      }));
      if (taskOrderEdit) edits.push(taskOrderEdit);
      const deliverableOrder = reorderEdit(
        previous.deliverables.map((item) => item.id),
        project.deliverables.map((item) => item.id),
        () => ({
          id: `reorder-deliverables:${project.id}`,
          op: 'reorder-deliverables',
          projectId: project.id,
          deliverableIds: project.deliverables.map((item) => item.id),
        }),
      );
      if (deliverableOrder) edits.push(deliverableOrder);
    }
    const projectOrder = reorderEdit(
      prev.projects.map((item) => item.id).filter((id) => taskOrder.projects.some((item) => item.id === id)),
      taskOrder.projects.map((item) => item.id).filter((id) => prev.projects.some((item) => item.id === id)),
      () => ({
        id: `reorder-projects:${taskOrder.id}`,
        op: 'reorder-projects',
        taskOrderId: taskOrder.id,
        projectIds: taskOrder.projects.map((item) => item.id),
      }),
    );
    if (projectOrder && sameIdSet(prev.projects.map((item) => item.id), taskOrder.projects.map((item) => item.id))) {
      edits.push({
        id: `reorder-projects:${taskOrder.id}`,
        op: 'reorder-projects',
        taskOrderId: taskOrder.id,
        projectIds: taskOrder.projects.map((item) => item.id),
      });
    }
  }

  pushPeople(edits, base, working);
  pushRules(edits, base, working);
  pushCatalog(edits, base, working);

  const order = reorderEdit(base.taskOrders.map((item) => item.id), working.taskOrders.map((item) => item.id), () => ({
    id: 'reorder-task-orders:plan',
    op: 'reorder-task-orders',
    taskOrderIds: working.taskOrders.map((item) => item.id),
  }));
  if (order) edits.push(order);

  return edits;
}

function sameIdSet(before: string[], after: string[]): boolean {
  if (before.length !== after.length) return false;
  const set = new Set(before);
  return after.every((id) => set.has(id));
}

function pushTaskOrderFields(edits: DraftEdit[], before: TaskOrder, after: TaskOrder) {
  const keys = ['number', 'title', 'pws', 'ceilingHours', 'fundedHours', 'popStart', 'popEnd', 'funds'] as const;
  for (const key of keys) {
    if (sameValue(before[key], after[key])) continue;
    const value = after[key] === undefined ? null : after[key];
    edits.push({
      id: `set-task-order-fields:${after.id}:${key}`,
      op: 'set-task-order-fields',
      taskOrderId: after.id,
      fields: { [key]: value } as TaskOrderFieldPatch,
    });
  }
}

function pushProjectFields(edits: DraftEdit[], before: Project, after: Project) {
  const keys = ['name', 'code', 'summary', 'popStart', 'popEnd', 'ceilingHours', 'fundedHours'] as const;
  for (const key of keys) {
    if (sameValue(before[key], after[key])) continue;
    edits.push({
      id: `set-project-fields:${after.id}:${key}`,
      op: 'set-project-fields',
      projectId: after.id,
      fields: { [key]: after[key] } as ProjectFieldPatch,
    });
  }
}

function pushTaskEdits(edits: DraftEdit[], before: Project, after: Project) {
  for (const task of before.tasks) {
    if (!after.tasks.some((item) => item.id === task.id)) {
      edits.push({ id: `remove-task:${task.id}`, op: 'remove-task', taskId: task.id });
    }
  }
  for (const task of after.tasks) {
    const prev = before.tasks.find((item) => item.id === task.id);
    if (!prev) {
      edits.push({ id: `upsert-task:${task.id}`, op: 'upsert-task', projectId: after.id, task: structuredClone(task) });
      continue;
    }
    const keys = ['name', 'laborCategoryId', 'start', 'durationDays', 'hours', 'assignments', 'dependencies', 'cycle', 'notes'] as const;
    for (const key of keys) {
      if (sameValue(prev[key], task[key])) continue;
      const value = task[key] === undefined ? null : task[key];
      edits.push({
        id: `set-task-fields:${task.id}:${key}`,
        op: 'set-task-fields',
        taskId: task.id,
        fields: { [key]: value } as TaskFieldPatch,
      });
    }
  }
}

function pushDeliverableEdits(edits: DraftEdit[], before: Project, after: Project) {
  for (const deliverable of before.deliverables) {
    if (!after.deliverables.some((item) => item.id === deliverable.id)) {
      edits.push({ id: `remove-deliverable:${deliverable.id}`, op: 'remove-deliverable', deliverableId: deliverable.id });
    }
  }
  for (const deliverable of after.deliverables) {
    const prev = before.deliverables.find((item) => item.id === deliverable.id);
    if (!prev) {
      edits.push({
        id: `upsert-deliverable:${deliverable.id}`,
        op: 'upsert-deliverable',
        projectId: after.id,
        deliverable: structuredClone(deliverable),
      });
      continue;
    }
    const keys = ['name', 'date', 'linkedTaskId'] as const;
    for (const key of keys) {
      if (sameValue(prev[key], deliverable[key])) continue;
      const value = deliverable[key] === undefined ? null : deliverable[key];
      edits.push({
        id: `set-deliverable-fields:${deliverable.id}:${key}`,
        op: 'set-deliverable-fields',
        deliverableId: deliverable.id,
        fields: { [key]: value },
      });
    }
  }
}

function pushPeople(edits: DraftEdit[], base: Program, working: Program) {
  for (const category of base.laborCategories) {
    if (!working.laborCategories.some((item) => item.id === category.id)) {
      edits.push({ id: `remove-labor-category:${category.id}`, op: 'remove-labor-category', categoryId: category.id });
    }
  }
  for (const category of working.laborCategories) {
    const prev = base.laborCategories.find((item) => item.id === category.id);
    if (!prev) {
      edits.push({ id: `upsert-labor-category:${category.id}`, op: 'upsert-labor-category', category: structuredClone(category) });
      continue;
    }
    for (const key of ['name', 'color'] as const) {
      if (prev[key] === category[key]) continue;
      edits.push({
        id: `set-labor-category-fields:${category.id}:${key}`,
        op: 'set-labor-category-fields',
        categoryId: category.id,
        fields: { [key]: category[key] },
      });
    }
  }
  for (const person of base.people) {
    if (!working.people.some((item) => item.id === person.id)) {
      edits.push({ id: `remove-person:${person.id}`, op: 'remove-person', personId: person.id });
    }
  }
  for (const person of working.people) {
    const prev = base.people.find((item) => item.id === person.id);
    if (!prev) {
      edits.push({ id: `upsert-person:${person.id}`, op: 'upsert-person', person: structuredClone(person) });
      continue;
    }
    const keys = ['name', 'laborCategoryId', 'weeklyCapacityHours', 'dailyCapacityHours', 'hourlyRate', 'notes'] as const;
    for (const key of keys) {
      if (sameValue(prev[key], person[key])) continue;
      const value = person[key] === undefined ? null : person[key];
      edits.push({
        id: `set-person-fields:${person.id}:${key}`,
        op: 'set-person-fields',
        personId: person.id,
        fields: { [key]: value } as PersonFieldPatch,
      });
    }
  }
  const categoryOrder = reorderEdit(
    base.laborCategories.map((item) => item.id),
    working.laborCategories.map((item) => item.id),
    () => ({ id: 'reorder-labor-categories:plan', op: 'reorder-labor-categories', categoryIds: working.laborCategories.map((item) => item.id) }),
  );
  if (categoryOrder) edits.push(categoryOrder);
  const peopleOrder = reorderEdit(base.people.map((item) => item.id), working.people.map((item) => item.id), () => ({
    id: 'reorder-people:plan',
    op: 'reorder-people',
    personIds: working.people.map((item) => item.id),
  }));
  if (peopleOrder) edits.push(peopleOrder);
}

function pushRules(edits: DraftEdit[], base: Program, working: Program) {
  const before = base.rules ?? [];
  const after = working.rules ?? [];
  for (const rule of before) {
    if (!after.some((item) => item.id === rule.id)) {
      edits.push({ id: `remove-rule:${rule.id}`, op: 'remove-rule', ruleId: rule.id });
    }
  }
  for (const rule of after) {
    const prev = before.find((item) => item.id === rule.id);
    if (!prev) {
      edits.push({ id: `upsert-rule:${rule.id}`, op: 'upsert-rule', rule: structuredClone(rule) });
      continue;
    }
    for (const key of ['text', 'enabled', 'scope', 'check'] as const) {
      if (sameValue(prev[key], rule[key])) continue;
      const value = rule[key] === undefined ? null : structuredClone(rule[key]);
      edits.push({
        id: `set-rule-fields:${rule.id}:${key}`,
        op: 'set-rule-fields',
        ruleId: rule.id,
        fields: { [key]: value } as RuleFieldPatch,
      });
    }
  }
  const order = reorderEdit(before.map((item) => item.id), after.map((item) => item.id), () => ({
    id: 'reorder-rules:plan',
    op: 'reorder-rules',
    ruleIds: after.map((item) => item.id),
  }));
  if (order) edits.push(order);
}

function pushCatalog(edits: DraftEdit[], base: Program, working: Program) {
  for (const template of base.templates) {
    if (!working.templates.some((item) => item.id === template.id)) {
      edits.push({ id: `remove-template:${template.id}`, op: 'remove-template', templateId: template.id });
    }
  }
  for (const template of working.templates) {
    const prev = base.templates.find((item) => item.id === template.id);
    if (!prev) {
      edits.push({ id: `upsert-template:${template.id}`, op: 'upsert-template', template: structuredClone(template) });
    } else if (!sameValue(prev, template)) {
      edits.push({ id: `upsert-template:${template.id}`, op: 'upsert-template', template: structuredClone(template) });
    }
  }
  const basePresets = base.presets ?? [];
  const workingPresets = working.presets ?? [];
  for (const preset of basePresets) {
    if (!workingPresets.some((item) => item.id === preset.id)) {
      edits.push({ id: `remove-preset:${preset.id}`, op: 'remove-preset', presetId: preset.id });
    }
  }
  for (const preset of workingPresets) {
    const prev = basePresets.find((item) => item.id === preset.id);
    if (!prev || !sameValue(prev, preset)) {
      edits.push({ id: `upsert-preset:${preset.id}`, op: 'upsert-preset', preset: structuredClone(preset) });
    }
  }
  const templateOrder = reorderEdit(base.templates.map((item) => item.id), working.templates.map((item) => item.id), () => ({
    id: 'reorder-templates:plan',
    op: 'reorder-templates',
    templateIds: working.templates.map((item) => item.id),
  }));
  if (templateOrder) edits.push(templateOrder);
  const presetOrder = reorderEdit(basePresets.map((item) => item.id), workingPresets.map((item) => item.id), () => ({
    id: 'reorder-presets:plan',
    op: 'reorder-presets',
    presetIds: workingPresets.map((item) => item.id),
  }));
  if (presetOrder) edits.push(presetOrder);
}

function failApply(errors: string[]): DraftApplyResult {
  return { ok: false, errors };
}

export function applyDraftEdits(basePlan: Program, edits: DraftEdit[]): DraftApplyResult {
  const program = stripPlanEnvelope(basePlan);
  const skipped: string[] = [];
  for (const edit of edits) {
    const error = applyOne(program, edit, skipped);
    if (error) return failApply([error]);
  }
  const refs = referenceErrors(program);
  if (refs.length > 0) return failApply(refs);
  return { ok: true, program, skipped };
}

function applyOne(program: Program, edit: DraftEdit, skipped: string[]): string | null {
  switch (edit.op) {
    case 'set-program-fields':
      if (edit.fields.name !== undefined) program.name = edit.fields.name;
      if (edit.fields.summary !== undefined) program.summary = edit.fields.summary;
      return null;
    case 'upsert-labor-category':
      replaceOrPush(program.laborCategories, edit.category);
      return null;
    case 'remove-labor-category':
      return removeById(program.laborCategories, edit.categoryId, skipped, edit.id);
    case 'set-labor-category-fields':
      return patchById(program.laborCategories, edit.categoryId, edit.fields, `Labor category ${edit.categoryId}`);
    case 'upsert-person':
      replaceOrPush(program.people, edit.person);
      return null;
    case 'remove-person':
      return removeById(program.people, edit.personId, skipped, edit.id);
    case 'set-person-fields':
      return patchPerson(program, edit.personId, edit.fields);
    case 'upsert-rule':
      program.rules = program.rules ?? [];
      replaceOrPush(program.rules, structuredClone(edit.rule));
      return null;
    case 'remove-rule':
      program.rules = program.rules ?? [];
      return removeById(program.rules, edit.ruleId, skipped, edit.id);
    case 'set-rule-fields':
      return patchRule(program, edit.ruleId, edit.fields);
    case 'reorder-rules':
      program.rules = program.rules ?? [];
      return reorder(program.rules, edit.ruleIds, 'rules');
    case 'upsert-template':
      replaceOrPush(program.templates, edit.template);
      return null;
    case 'remove-template':
      return removeById(program.templates, edit.templateId, skipped, edit.id);
    case 'upsert-preset':
      program.presets = program.presets ?? [];
      replaceOrPush(program.presets, edit.preset);
      return null;
    case 'remove-preset':
      program.presets = program.presets ?? [];
      return removeById(program.presets, edit.presetId, skipped, edit.id);
    case 'upsert-task-order':
      replaceOrPush(program.taskOrders, structuredClone(edit.taskOrder));
      return null;
    case 'remove-task-order':
      return removeById(program.taskOrders, edit.taskOrderId, skipped, edit.id);
    case 'set-task-order-fields':
      return patchTaskOrder(program, edit.taskOrderId, edit.fields);
    case 'upsert-project': {
      const taskOrder = findTaskOrder(program, edit.taskOrderId);
      if (!taskOrder) return `Task order ${edit.taskOrderId} was not found.`;
      const existing = findProject(program, edit.project.id);
      if (existing && existing.taskOrder.id !== taskOrder.id) {
        existing.taskOrder.projects = existing.taskOrder.projects.filter((item) => item.id !== edit.project.id);
      }
      replaceOrPush(taskOrder.projects, structuredClone(edit.project));
      return null;
    }
    case 'remove-project': {
      const located = findProject(program, edit.projectId);
      if (!located) {
        skipped.push(edit.id);
        return null;
      }
      located.taskOrder.projects = located.taskOrder.projects.filter((item) => item.id !== edit.projectId);
      return null;
    }
    case 'set-project-fields':
      return patchProject(program, edit.projectId, edit.fields);
    case 'upsert-task': {
      const located = findProject(program, edit.projectId);
      if (!located) return `Project ${edit.projectId} was not found.`;
      const previous = findTask(program, edit.task.id);
      if (previous && previous.project.id !== located.project.id) {
        previous.project.tasks = previous.project.tasks.filter((item) => item.id !== edit.task.id);
      }
      replaceOrPush(located.project.tasks, structuredClone(edit.task));
      return null;
    }
    case 'remove-task': {
      const located = findTask(program, edit.taskId);
      if (!located) {
        skipped.push(edit.id);
        return null;
      }
      located.project.tasks = located.project.tasks.filter((item) => item.id !== edit.taskId);
      return null;
    }
    case 'set-task-fields':
      return patchTask(program, edit.taskId, edit.fields);
    case 'upsert-deliverable': {
      const located = findProject(program, edit.projectId);
      if (!located) return `Project ${edit.projectId} was not found.`;
      const previous = findDeliverable(program, edit.deliverable.id);
      if (previous && previous.project.id !== located.project.id) {
        previous.project.deliverables = previous.project.deliverables.filter((item) => item.id !== edit.deliverable.id);
      }
      replaceOrPush(located.project.deliverables, structuredClone(edit.deliverable));
      return null;
    }
    case 'remove-deliverable': {
      const located = findDeliverable(program, edit.deliverableId);
      if (!located) {
        skipped.push(edit.id);
        return null;
      }
      located.project.deliverables = located.project.deliverables.filter((item) => item.id !== edit.deliverableId);
      return null;
    }
    case 'set-deliverable-fields':
      return patchDeliverable(program, edit.deliverableId, edit.fields);
    case 'reorder-labor-categories':
      return reorder(program.laborCategories, edit.categoryIds, 'labor categories');
    case 'reorder-people':
      return reorder(program.people, edit.personIds, 'people');
    case 'reorder-templates':
      return reorder(program.templates, edit.templateIds, 'templates');
    case 'reorder-presets':
      program.presets = program.presets ?? [];
      return reorder(program.presets, edit.presetIds, 'presets');
    case 'reorder-task-orders':
      return reorder(program.taskOrders, edit.taskOrderIds, 'task orders');
    case 'reorder-projects': {
      const taskOrder = findTaskOrder(program, edit.taskOrderId);
      if (!taskOrder) return `Task order ${edit.taskOrderId} was not found.`;
      return reorder(taskOrder.projects, edit.projectIds, 'projects');
    }
    case 'reorder-tasks': {
      const project = findProject(program, edit.projectId);
      if (!project) return `Project ${edit.projectId} was not found.`;
      return reorder(project.project.tasks, edit.taskIds, 'tasks');
    }
    case 'reorder-deliverables': {
      const project = findProject(program, edit.projectId);
      if (!project) return `Project ${edit.projectId} was not found.`;
      return reorder(project.project.deliverables, edit.deliverableIds, 'deliverables');
    }
    default:
      return 'Unknown draft edit.';
  }
}

function replaceOrPush<T extends { id: string }>(list: T[], item: T) {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index >= 0) list[index] = item;
  else list.push(item);
}

function removeById<T extends { id: string }>(list: T[], id: string, skipped: string[], editId: string): string | null {
  const index = list.findIndex((entry) => entry.id === id);
  if (index < 0) {
    skipped.push(editId);
    return null;
  }
  list.splice(index, 1);
  return null;
}

function patchById<T extends { id: string }>(list: T[], id: string, fields: object, label: string): string | null {
  const item = list.find((entry) => entry.id === id);
  if (!item) return `${label} was not found.`;
  Object.assign(item, fields);
  return null;
}

function patchPerson(program: Program, personId: string, fields: PersonFieldPatch): string | null {
  const person = findPerson(program, personId);
  if (!person) return `Person ${personId} was not found.`;
  if (fields.name !== undefined) person.name = fields.name;
  if (fields.laborCategoryId !== undefined) person.laborCategoryId = fields.laborCategoryId;
  if (fields.weeklyCapacityHours !== undefined) person.weeklyCapacityHours = fields.weeklyCapacityHours;
  if ('dailyCapacityHours' in fields) {
    if (fields.dailyCapacityHours == null) delete person.dailyCapacityHours;
    else person.dailyCapacityHours = fields.dailyCapacityHours;
  }
  if ('hourlyRate' in fields) {
    if (fields.hourlyRate == null) delete person.hourlyRate;
    else person.hourlyRate = fields.hourlyRate;
  }
  if ('notes' in fields) {
    if (fields.notes == null || fields.notes === '') delete person.notes;
    else person.notes = fields.notes;
  }
  return null;
}

function patchRule(program: Program, ruleId: string, fields: RuleFieldPatch): string | null {
  const rule = (program.rules ?? []).find((item) => item.id === ruleId);
  if (!rule) return `Rule ${ruleId} was not found.`;
  if (fields.text !== undefined) rule.text = fields.text;
  if (fields.enabled !== undefined) rule.enabled = fields.enabled;
  if ('scope' in fields) {
    if (fields.scope == null) delete rule.scope;
    else rule.scope = structuredClone(fields.scope);
  }
  if ('check' in fields) {
    if (fields.check == null) delete rule.check;
    else rule.check = structuredClone(fields.check);
  }
  return null;
}

function patchTaskOrder(program: Program, taskOrderId: string, fields: TaskOrderFieldPatch): string | null {
  const taskOrder = findTaskOrder(program, taskOrderId);
  if (!taskOrder) return `Task order ${taskOrderId} was not found.`;
  const { funds, ...rest } = fields;
  Object.assign(taskOrder, rest);
  if ('funds' in fields) {
    if (funds == null) delete taskOrder.funds;
    else taskOrder.funds = structuredClone(funds);
  }
  return null;
}

function patchProject(program: Program, projectId: string, fields: ProjectFieldPatch): string | null {
  const located = findProject(program, projectId);
  if (!located) return `Project ${projectId} was not found.`;
  Object.assign(located.project, fields);
  return null;
}

function patchTask(program: Program, taskId: string, fields: TaskFieldPatch): string | null {
  const located = findTask(program, taskId);
  if (!located) return `Task ${taskId} was not found.`;
  const task = located.task;
  if (fields.name !== undefined) task.name = fields.name;
  if (fields.laborCategoryId !== undefined) task.laborCategoryId = fields.laborCategoryId;
  if (fields.start !== undefined) task.start = fields.start;
  if (fields.durationDays !== undefined) task.durationDays = fields.durationDays;
  if (fields.hours !== undefined) task.hours = fields.hours;
  if (fields.assignments !== undefined) task.assignments = structuredClone(fields.assignments);
  if (fields.dependencies !== undefined) task.dependencies = structuredClone(fields.dependencies);
  if ('cycle' in fields) {
    if (fields.cycle == null) delete task.cycle;
    else task.cycle = fields.cycle;
  }
  if ('notes' in fields) {
    if (fields.notes == null || fields.notes === '') delete task.notes;
    else task.notes = fields.notes;
  }
  return null;
}

function patchDeliverable(
  program: Program,
  deliverableId: string,
  fields: { name?: string; date?: string; linkedTaskId?: string | null },
): string | null {
  const located = findDeliverable(program, deliverableId);
  if (!located) return `Deliverable ${deliverableId} was not found.`;
  if (fields.name !== undefined) located.deliverable.name = fields.name;
  if (fields.date !== undefined) located.deliverable.date = fields.date;
  if ('linkedTaskId' in fields) {
    if (fields.linkedTaskId == null || fields.linkedTaskId === '') delete located.deliverable.linkedTaskId;
    else located.deliverable.linkedTaskId = fields.linkedTaskId;
  }
  return null;
}

function reorder<T extends { id: string }>(list: T[], ids: string[], label: string): string | null {
  if (list.length !== ids.length || ids.some((id) => !list.some((item) => item.id === id))) {
    return `Could not reorder ${label}.`;
  }
  const byId = new Map(list.map((item) => [item.id, item]));
  list.splice(0, list.length, ...ids.map((id) => byId.get(id)!));
  return null;
}

function referenceErrors(program: Program): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const claim = (id: string, label: string) => {
    if (ids.has(id)) errors.push(`Duplicate id "${id}" on ${label}.`);
    ids.add(id);
  };
  claim(program.id, 'the plan');
  for (const category of program.laborCategories) claim(category.id, category.name);
  for (const person of program.people) claim(person.id, person.name);
  for (const rule of program.rules ?? []) claim(rule.id, rule.text);
  for (const template of program.templates) claim(template.id, template.name);
  for (const preset of program.presets ?? []) claim(preset.id, preset.name);
  const categories = new Set(program.laborCategories.map((item) => item.id));
  const people = new Set(program.people.map((item) => item.id));
  const taskIds = new Set<string>();
  for (const taskOrder of program.taskOrders) {
    claim(taskOrder.id, taskOrder.number);
    if (taskOrder.popEnd < taskOrder.popStart) errors.push(`${taskOrder.number} ends before it starts.`);
    for (const project of taskOrder.projects) {
      claim(project.id, project.name);
      if (project.popEnd < project.popStart) errors.push(`${project.name} ends before it starts.`);
      for (const task of project.tasks) {
        claim(task.id, task.name);
        taskIds.add(task.id);
      }
      for (const deliverable of project.deliverables) claim(deliverable.id, deliverable.name);
    }
  }
  for (const person of program.people) {
    if (!categories.has(person.laborCategoryId)) errors.push(`Person "${person.name}" uses an unknown labor category.`);
  }
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        if (task.laborCategoryId && !categories.has(task.laborCategoryId)) {
          errors.push(`Task "${task.name}" uses an unknown labor category.`);
        }
        for (const assignment of task.assignments) {
          if (!people.has(assignment.personId)) errors.push(`Task "${task.name}" assigns an unknown person.`);
        }
        for (const dependency of task.dependencies) {
          if (!taskIds.has(dependency.predecessorId)) errors.push(`Task "${task.name}" depends on an unknown task.`);
          if (dependency.predecessorId === task.id) errors.push(`Task "${task.name}" cannot depend on itself.`);
        }
      }
      for (const deliverable of project.deliverables) {
        if (deliverable.linkedTaskId && !taskIds.has(deliverable.linkedTaskId)) {
          errors.push(`Deliverable "${deliverable.name}" links to an unknown task.`);
        }
      }
    }
  }
  const projects = new Set<string>();
  const taskOrders = new Set(program.taskOrders.map((taskOrder) => taskOrder.id));
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) projects.add(project.id);
  }
  for (const rule of program.rules ?? []) {
    const scope = rule.scope;
    if (!scope) continue;
    if (scope.kind === 'person' && !people.has(scope.personId)) {
      errors.push(`Rule "${rule.text}" refers to an unknown person.`);
    }
    if (scope.kind === 'project' && !projects.has(scope.projectId)) {
      errors.push(`Rule "${rule.text}" refers to an unknown project.`);
    }
    if (scope.kind === 'taskOrder' && !taskOrders.has(scope.taskOrderId)) {
      errors.push(`Rule "${rule.text}" refers to an unknown task order.`);
    }
  }
  return errors;
}

export function materializeDraft(draft: PlanDraft): DraftApplyResult {
  return applyDraftEdits(draft.base, draft.edits);
}

export function viewProgram(file: Program): Program {
  const active = file.activeDraftId ? file.drafts?.find((draft) => draft.id === file.activeDraftId) : undefined;
  if (!active) return stripPlanEnvelope(file);
  const applied = materializeDraft(active);
  return applied.ok ? applied.program : stripPlanEnvelope(file);
}

function stamp(now?: string): string {
  return now ?? new Date().toISOString();
}

export function createPlanDraft(
  basePlan: Program,
  name: string,
  edits: DraftEdit[] = [],
  now?: string,
): { ok: true; draft: PlanDraft } | { ok: false; errors: string[] } {
  const base = stripPlanEnvelope(basePlan);
  const applied = applyDraftEdits(base, edits);
  if (!applied.ok) return applied;
  const when = stamp(now);
  return {
    ok: true,
    draft: {
      id: uid('draft'),
      name: name.trim() || 'Draft',
      createdAt: when,
      updatedAt: when,
      base,
      edits: editsFromPlans(base, applied.program),
    },
  };
}

export function withDraftEdits(
  draft: PlanDraft,
  edits: DraftEdit[],
  now?: string,
): { ok: true; draft: PlanDraft; program: Program } | { ok: false; errors: string[] } {
  const applied = applyDraftEdits(draft.base, [...draft.edits, ...edits]);
  if (!applied.ok) return applied;
  return {
    ok: true,
    program: applied.program,
    draft: { ...draft, edits: editsFromPlans(draft.base, applied.program), updatedAt: stamp(now) },
  };
}

export function rejectDraftChanges(draft: PlanDraft, editIds: string[], now?: string): PlanDraft {
  const drop = new Set(editIds);
  const remaining = draft.edits.filter((edit) => !drop.has(edit.id));
  const kept: DraftEdit[] = [];
  for (const edit of remaining) {
    const trial = applyDraftEdits(draft.base, [...kept, edit]);
    if (trial.ok) kept.push(edit);
  }
  const applied = applyDraftEdits(draft.base, kept);
  return {
    ...draft,
    edits: applied.ok ? editsFromPlans(draft.base, applied.program) : kept,
    updatedAt: stamp(now),
  };
}

export function acceptDraftChanges(
  committed: Program,
  draft: PlanDraft,
  editIds: string[],
  now?: string,
): { ok: true; committed: Program; draft: PlanDraft } | { ok: false; errors: string[] } {
  if (draftIsStale(draft, committed)) {
    return { ok: false, errors: ['The committed plan changed after this draft started. Apply or discard the whole draft.'] };
  }
  let committedPlan = stripPlanEnvelope(committed);
  let current = draft;
  for (const editId of editIds) {
    if (!current.edits.some((edit) => edit.id === editId)) continue;
    const edit = current.edits.find((item) => item.id === editId);
    if (!edit) continue;
    const applied = applyDraftEdits(committedPlan, [edit]);
    if (!applied.ok) return applied;
    const working = materializeDraft(current);
    if (!working.ok) return working;
    committedPlan = applied.program;
    current = {
      ...current,
      base: applied.program,
      edits: editsFromPlans(applied.program, working.program),
      updatedAt: stamp(now),
    };
  }
  return { ok: true, committed: committedPlan, draft: current };
}

export function describeDraftEdit(draft: PlanDraft, edit: DraftEdit): DraftChangeView {
  const working = materializeDraft(draft);
  const plan = working.ok ? working.program : draft.base;
  switch (edit.op) {
    case 'set-program-fields':
      return row(edit.id, 'Plan', fieldDetail('name' in edit.fields ? 'name' : 'summary', planValue(draft.base, edit), nextProgramValue(edit)));
    case 'set-task-fields': {
      const task = findTask(draft.base, edit.taskId) ?? findTask(plan, edit.taskId);
      const key = Object.keys(edit.fields)[0] ?? 'field';
      const before = task ? task.task[key as keyof Task] : undefined;
      return row(edit.id, taskLabel(task), fieldDetail(key, before, edit.fields[key as keyof TaskFieldPatch], draft.base));
    }
    case 'set-deliverable-fields': {
      const located = findDeliverable(draft.base, edit.deliverableId) ?? findDeliverable(plan, edit.deliverableId);
      const key = Object.keys(edit.fields)[0] ?? 'field';
      const before = located ? located.deliverable[key as keyof Deliverable] : undefined;
      return row(edit.id, located ? located.deliverable.name : 'Deliverable', fieldDetail(key, before, edit.fields[key as keyof typeof edit.fields]));
    }
    case 'set-project-fields': {
      const located = findProject(draft.base, edit.projectId);
      const key = Object.keys(edit.fields)[0] ?? 'field';
      const before = located ? located.project[key as keyof Project] : undefined;
      return row(edit.id, located?.project.name ?? 'Project', fieldDetail(key, before, edit.fields[key as keyof ProjectFieldPatch]));
    }
    case 'set-task-order-fields': {
      const taskOrder = findTaskOrder(draft.base, edit.taskOrderId);
      const key = Object.keys(edit.fields)[0] ?? 'field';
      const before = taskOrder ? taskOrder[key as keyof TaskOrder] : undefined;
      return row(edit.id, taskOrder?.number ?? 'Task order', fieldDetail(key, before, edit.fields[key as keyof TaskOrderFieldPatch]));
    }
    case 'set-person-fields': {
      const person = findPerson(draft.base, edit.personId);
      const key = Object.keys(edit.fields)[0] ?? 'field';
      const before = person ? person[key as keyof Person] : undefined;
      return row(edit.id, person?.name ?? 'Person', fieldDetail(key, before, edit.fields[key as keyof PersonFieldPatch], draft.base));
    }
    case 'set-rule-fields': {
      const rule = draft.base.rules?.find((item) => item.id === edit.ruleId);
      const key = Object.keys(edit.fields)[0] ?? 'field';
      const before = rule ? rule[key as keyof PlanRule] : undefined;
      return row(edit.id, rule?.text ?? 'Plan rule', fieldDetail(key, before, edit.fields[key as keyof RuleFieldPatch]));
    }
    case 'upsert-rule':
      return row(edit.id, edit.rule.text, 'Add plan rule');
    case 'remove-rule':
      return row(edit.id, draft.base.rules?.find((item) => item.id === edit.ruleId)?.text ?? 'Plan rule', 'Remove plan rule');
    case 'set-labor-category-fields': {
      const category = draft.base.laborCategories.find((item) => item.id === edit.categoryId);
      const key = Object.keys(edit.fields)[0] ?? 'field';
      return row(edit.id, category?.name ?? 'Labor category', fieldDetail(key, category?.[key as 'name' | 'color'], edit.fields[key as 'name' | 'color']));
    }
    case 'upsert-task':
      return row(edit.id, edit.task.name, 'Add task');
    case 'remove-task':
      return row(edit.id, findTask(draft.base, edit.taskId)?.task.name ?? 'Task', 'Remove task');
    case 'upsert-deliverable':
      return row(edit.id, edit.deliverable.name, 'Add deliverable');
    case 'remove-deliverable':
      return row(edit.id, findDeliverable(draft.base, edit.deliverableId)?.deliverable.name ?? 'Deliverable', 'Remove deliverable');
    case 'upsert-project':
      return row(edit.id, edit.project.name, 'Add project');
    case 'remove-project':
      return row(edit.id, findProject(draft.base, edit.projectId)?.project.name ?? 'Project', 'Remove project');
    case 'upsert-task-order':
      return row(edit.id, edit.taskOrder.number, 'Add task order');
    case 'remove-task-order':
      return row(edit.id, findTaskOrder(draft.base, edit.taskOrderId)?.number ?? 'Task order', 'Remove task order');
    case 'upsert-person':
      return row(edit.id, edit.person.name, 'Add person');
    case 'remove-person':
      return row(edit.id, findPerson(draft.base, edit.personId)?.name ?? 'Person', 'Remove person');
    case 'upsert-labor-category':
      return row(edit.id, edit.category.name, 'Add labor category');
    case 'remove-labor-category':
      return row(edit.id, draft.base.laborCategories.find((item) => item.id === edit.categoryId)?.name ?? 'Labor category', 'Remove labor category');
    case 'upsert-template':
      return row(edit.id, edit.template.name, 'Update template');
    case 'remove-template':
      return row(edit.id, draft.base.templates.find((item) => item.id === edit.templateId)?.name ?? 'Template', 'Remove template');
    case 'upsert-preset':
      return row(edit.id, edit.preset.name, 'Update preset');
    case 'remove-preset':
      return row(edit.id, draft.base.presets?.find((item) => item.id === edit.presetId)?.name ?? 'Preset', 'Remove preset');
    default:
      return row(edit.id, 'Order', 'Reorder items');
  }
}

function planValue(base: Program, edit: DraftEdit): unknown {
  if (edit.op !== 'set-program-fields') return undefined;
  if (edit.fields.name !== undefined) return base.name;
  return base.summary;
}

function nextProgramValue(edit: Extract<DraftEdit, { op: 'set-program-fields' }>): unknown {
  if (edit.fields.name !== undefined) return edit.fields.name;
  return edit.fields.summary;
}

function taskLabel(located: ReturnType<typeof findTask>): string {
  if (!located) return 'Task';
  return `${located.task.name} · ${located.project.name}`;
}

function row(id: string, summary: string, detail: string): DraftChangeView {
  return { id, summary, detail };
}

function fieldDetail(field: string, before: unknown, after: unknown, program?: Program): string {
  const label = field === 'popStart' || field === 'popEnd' ? field : field;
  return `${label}: ${showValue(field, before, program)} → ${showValue(field, after, program)}`;
}

function showValue(field: string, value: unknown, program?: Program): string {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'string' && (field === 'start' || field === 'date' || field === 'popStart' || field === 'popEnd' || field === 'asOf')) {
    return formatShort(value);
  }
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  if (field === 'assignments' && Array.isArray(value)) {
    return value.map((item) => `${program ? personName(program, item.personId) : item.personId} ${item.hours}h`).join(', ') || '—';
  }
  if (field === 'dependencies' && Array.isArray(value)) {
    return value.map((item) => `${item.type} ${item.predecessorId} lag ${item.lagDays}`).join(', ') || '—';
  }
  if (field === 'funds' && value && typeof value === 'object') return 'funds updated';
  return stableStringify(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const EDIT_OPS = new Set<DraftEdit['op']>([
  'set-program-fields',
  'upsert-labor-category',
  'remove-labor-category',
  'set-labor-category-fields',
  'upsert-person',
  'remove-person',
  'set-person-fields',
  'upsert-rule',
  'remove-rule',
  'set-rule-fields',
  'reorder-rules',
  'upsert-template',
  'remove-template',
  'upsert-preset',
  'remove-preset',
  'upsert-task-order',
  'remove-task-order',
  'set-task-order-fields',
  'upsert-project',
  'remove-project',
  'set-project-fields',
  'upsert-task',
  'remove-task',
  'set-task-fields',
  'upsert-deliverable',
  'remove-deliverable',
  'set-deliverable-fields',
  'reorder-labor-categories',
  'reorder-people',
  'reorder-templates',
  'reorder-presets',
  'reorder-task-orders',
  'reorder-projects',
  'reorder-tasks',
  'reorder-deliverables',
]);

export function parseDraftEdit(value: unknown, path: string): { ok: true; edit: DraftEdit } | { ok: false; error: string } {
  if (!isRecord(value) || typeof value.op !== 'string' || !EDIT_OPS.has(value.op as DraftEdit['op'])) {
    return { ok: false, error: `${path}.op is not a draft edit.` };
  }
  const op = value.op as DraftEdit['op'];
  const id = typeof value.id === 'string' && value.id.trim() ? value.id : `${op}:${path}`;
  const text = (key: string) => (typeof value[key] === 'string' && value[key].trim() ? (value[key] as string) : null);
  const list = (key: string) => (Array.isArray(value[key]) && value[key].every((item) => typeof item === 'string') ? (value[key] as string[]) : null);
  const fields = isRecord(value.fields) ? value.fields : null;
  const body = (key: string) => (isRecord(value[key]) && typeof value[key].id === 'string' ? structuredClone(value[key]) : null);
  const edit = { ...structuredClone(value), id, op } as DraftEdit;
  switch (op) {
    case 'set-program-fields':
    case 'set-labor-category-fields':
    case 'set-person-fields':
    case 'set-rule-fields':
    case 'set-task-order-fields':
    case 'set-project-fields':
    case 'set-task-fields':
    case 'set-deliverable-fields':
      if (!fields || Object.keys(fields).length === 0) return { ok: false, error: `${path}.fields must list at least one field.` };
      return { ok: true, edit };
    case 'remove-labor-category':
    case 'remove-person':
    case 'remove-rule':
    case 'remove-template':
    case 'remove-preset':
    case 'remove-task-order':
    case 'remove-project':
    case 'remove-task':
    case 'remove-deliverable':
      if (!Object.values(edit).some((item) => typeof item === 'string' && item !== op && item !== id)) {
        return { ok: false, error: `${path} is missing an id.` };
      }
      return { ok: true, edit };
    case 'upsert-labor-category':
    case 'upsert-person':
    case 'upsert-rule':
    case 'upsert-template':
    case 'upsert-preset':
    case 'upsert-task-order':
    case 'upsert-project':
    case 'upsert-task':
    case 'upsert-deliverable': {
      const key = op === 'upsert-labor-category' ? 'category'
        : op === 'upsert-person' ? 'person'
          : op === 'upsert-rule' ? 'rule'
          : op === 'upsert-template' ? 'template'
            : op === 'upsert-preset' ? 'preset'
              : op === 'upsert-task-order' ? 'taskOrder'
                : op === 'upsert-project' ? 'project'
                  : op === 'upsert-task' ? 'task'
                    : 'deliverable';
      if (!body(key)) return { ok: false, error: `${path}.${key} must be an object with an id.` };
      if ((op === 'upsert-project' || op === 'upsert-task' || op === 'upsert-deliverable') && !text('projectId') && op !== 'upsert-project' && !text('taskOrderId')) {
        return { ok: false, error: `${path} is missing a parent id.` };
      }
      if (op === 'upsert-project' && !text('taskOrderId')) return { ok: false, error: `${path}.taskOrderId is required.` };
      if ((op === 'upsert-task' || op === 'upsert-deliverable') && !text('projectId')) return { ok: false, error: `${path}.projectId is required.` };
      return { ok: true, edit };
    }
    case 'reorder-labor-categories':
    case 'reorder-people':
    case 'reorder-rules':
    case 'reorder-templates':
    case 'reorder-presets':
    case 'reorder-task-orders':
    case 'reorder-projects':
    case 'reorder-tasks':
    case 'reorder-deliverables': {
      const key = op === 'reorder-labor-categories' ? 'categoryIds'
        : op === 'reorder-people' ? 'personIds'
          : op === 'reorder-rules' ? 'ruleIds'
          : op === 'reorder-templates' ? 'templateIds'
            : op === 'reorder-presets' ? 'presetIds'
              : op === 'reorder-task-orders' ? 'taskOrderIds'
                : op === 'reorder-projects' ? 'projectIds'
                  : op === 'reorder-tasks' ? 'taskIds'
                    : 'deliverableIds';
      if (!list(key)) return { ok: false, error: `${path}.${key} must be a list of ids.` };
      if ((op === 'reorder-projects' && !text('taskOrderId')) || ((op === 'reorder-tasks' || op === 'reorder-deliverables') && !text('projectId'))) {
        return { ok: false, error: `${path} is missing a parent id.` };
      }
      return { ok: true, edit };
    }
    default:
      return { ok: false, error: `${path}.op is not a draft edit.` };
  }
}
