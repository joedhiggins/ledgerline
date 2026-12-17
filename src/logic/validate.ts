import { isIsoDate } from './dates';
import { applyDraftEdits, editsFromPlans, parseDraftEdit, stripPlanEnvelope, type PlanDraft } from './draft';
import { roundHours, uid } from './format';
import { isTaskCycle } from './cycle';
import { applyPlanMigrations } from './migrations';
import { weeklyCapacityFromDaily } from './people';
import { assertRuleReferences, normalizePlanRules } from './plan-rules';
import { SCHEMA_VERSION, type Assignment, type Dependency, type DependencyType, type Deliverable, type LaborCategory, type Person, type Program, type Project, type ProjectPreset, type Task, type TaskCycle, type TaskOrder, type TaskOrderFunds, type TaskTemplate, type TemplateStep } from '../types';

const DEP_TYPES: DependencyType[] = ['FS', 'SS', 'FF', 'SF'];

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function needRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(`${path} must be an object.`);
  return value;
}

function needString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(`${path} must be a non-empty string.`);
  return value;
}

function optionalString(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') fail(`${path} must be a string.`);
  return value;
}

function needNumber(value: unknown, path: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    fail(`${path} must be a number${min > 0 ? ` of at least ${min}` : ' of zero or more'}.`);
  }
  return value;
}

function needDate(value: unknown, path: string): string {
  if (typeof value !== 'string' || !isIsoDate(value)) fail(`${path} must be a YYYY-MM-DD date.`);
  return value;
}

function needArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(`${path} must be an array.`);
  return value;
}

function needId(value: unknown, path: string, ids: Set<string>): string {
  const id = needString(value, path);
  if (ids.has(id)) fail(`Duplicate id "${id}" at ${path}.`);
  ids.add(id);
  return id;
}

function normalizeDependency(value: unknown, path: string, taskId: string): Dependency {
  const record = needRecord(value, path);
  const predecessorId = needString(record.predecessorId, `${path}.predecessorId`);
  if (predecessorId === taskId) fail(`${path} cannot depend on its own task.`);
  const typeValue = record.type ?? 'FS';
  if (typeof typeValue !== 'string' || !DEP_TYPES.includes(typeValue as DependencyType)) {
    fail(`${path}.type must be FS, SS, FF, or SF.`);
  }
  return {
    predecessorId,
    type: typeValue as DependencyType,
    lagDays: Math.round(needNumber(record.lagDays ?? 0, `${path}.lagDays`, -3650)),
  };
}

function normalizeAssignment(value: unknown, path: string): Assignment {
  const record = needRecord(value, path);
  return {
    personId: needString(record.personId, `${path}.personId`),
    hours: roundHours(needNumber(record.hours, `${path}.hours`)),
  };
}

function normalizeTask(value: unknown, path: string, ids: Set<string>): Task {
  const record = needRecord(value, path);
  const id = needId(record.id, `${path}.id`, ids);
  const assignments = needArray(record.assignments ?? [], `${path}.assignments`).map((item, index) =>
    normalizeAssignment(item, `${path}.assignments[${index}]`),
  );
  const byPerson = new Map<string, number>();
  for (const assignment of assignments) {
    if (assignment.hours <= 0) continue;
    byPerson.set(assignment.personId, assignment.hours);
  }
  const uniqueAssignments = [...byPerson.entries()].map(([personId, hours]) => ({ personId, hours }));
  const assigned = uniqueAssignments.reduce((sum, assignment) => sum + assignment.hours, 0);
  let hours = roundHours(needNumber(record.hours, `${path}.hours`));
  if (assigned > hours) hours = roundHours(assigned);
  const seen = new Set<string>();
  const dependencies = needArray(record.dependencies ?? [], `${path}.dependencies`)
    .map((item, index) => normalizeDependency(item, `${path}.dependencies[${index}]`, id))
    .filter((dep) => {
      const key = `${dep.predecessorId}:${dep.type}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const notes = optionalString(record.notes, `${path}.notes`);
  const cycle = optionalCycle(record.cycle, `${path}.cycle`);
  return {
    id,
    name: needString(record.name, `${path}.name`),
    laborCategoryId: typeof record.laborCategoryId === 'string' ? record.laborCategoryId : '',
    start: needDate(record.start, `${path}.start`),
    durationDays: Math.max(1, Math.round(needNumber(record.durationDays, `${path}.durationDays`, 1))),
    hours,
    assignments: uniqueAssignments,
    dependencies,
    ...(cycle ? { cycle } : {}),
    ...(notes ? { notes } : {}),
  };
}

function optionalCycle(value: unknown, path: string): TaskCycle | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !isTaskCycle(value)) {
    fail(`${path} must be planning, reporting, execution, or other.`);
  }
  return value;
}

function normalizeDeliverable(value: unknown, path: string, ids: Set<string>): Deliverable {
  const record = needRecord(value, path);
  const linked = optionalString(record.linkedTaskId, `${path}.linkedTaskId`);
  return {
    id: needId(record.id, `${path}.id`, ids),
    name: needString(record.name, `${path}.name`),
    date: needDate(record.date, `${path}.date`),
    ...(linked ? { linkedTaskId: linked } : {}),
  };
}

function normalizeProject(value: unknown, path: string, ids: Set<string>): Project {
  const record = needRecord(value, path);
  const popStart = needDate(record.popStart, `${path}.popStart`);
  const popEnd = needDate(record.popEnd, `${path}.popEnd`);
  if (popEnd < popStart) fail(`${path} period of performance ends before it starts.`);
  return {
    id: needId(record.id, `${path}.id`, ids),
    name: needString(record.name, `${path}.name`),
    code: needString(record.code, `${path}.code`),
    summary: typeof record.summary === 'string' ? record.summary : '',
    popStart,
    popEnd,
    ceilingHours: needNumber(record.ceilingHours, `${path}.ceilingHours`),
    fundedHours: needNumber(record.fundedHours, `${path}.fundedHours`),
    tasks: needArray(record.tasks, `${path}.tasks`).map((item, index) => normalizeTask(item, `${path}.tasks[${index}]`, ids)),
    deliverables: needArray(record.deliverables ?? [], `${path}.deliverables`).map((item, index) =>
      normalizeDeliverable(item, `${path}.deliverables[${index}]`, ids),
    ),
  };
}

function normalizeTaskOrder(value: unknown, path: string, ids: Set<string>): TaskOrder {
  const record = needRecord(value, path);
  const popStart = needDate(record.popStart, `${path}.popStart`);
  const popEnd = needDate(record.popEnd, `${path}.popEnd`);
  if (popEnd < popStart) fail(`${path} period of performance ends before it starts.`);
  return {
    id: needId(record.id, `${path}.id`, ids),
    number: needString(record.number, `${path}.number`),
    title: needString(record.title, `${path}.title`),
    pws: needString(record.pws, `${path}.pws`),
    ceilingHours: needNumber(record.ceilingHours, `${path}.ceilingHours`),
    fundedHours: needNumber(record.fundedHours, `${path}.fundedHours`),
    popStart,
    popEnd,
    projects: needArray(record.projects, `${path}.projects`).map((item, index) =>
      normalizeProject(item, `${path}.projects[${index}]`, ids),
    ),
    ...(record.funds !== undefined ? { funds: normalizeFunds(record.funds, `${path}.funds`) } : {}),
  };
}

function normalizeFunds(value: unknown, path: string): TaskOrderFunds {
  const record = needRecord(value, path);
  return {
    fundedCost: needNumber(record.fundedCost, `${path}.fundedCost`),
    fundedFee: needNumber(record.fundedFee, `${path}.fundedFee`),
    invoiced: needNumber(record.invoiced, `${path}.invoiced`),
    incurredNotBilled: needNumber(record.incurredNotBilled, `${path}.incurredNotBilled`),
    asOf: needDate(record.asOf, `${path}.asOf`),
  };
}

function normalizePerson(value: unknown, path: string, ids: Set<string>): Person {
  const record = needRecord(value, path);
  const notes = optionalString(record.notes, `${path}.notes`);
  const daily = record.dailyCapacityHours === undefined ? undefined : needNumber(record.dailyCapacityHours, `${path}.dailyCapacityHours`, 0.1);
  const weekly = record.weeklyCapacityHours === undefined && daily !== undefined
    ? weeklyCapacityFromDaily(daily)
    : needNumber(record.weeklyCapacityHours, `${path}.weeklyCapacityHours`, 1);
  const rate = record.hourlyRate === undefined ? undefined : needNumber(record.hourlyRate, `${path}.hourlyRate`);
  return {
    id: needId(record.id, `${path}.id`, ids),
    name: needString(record.name, `${path}.name`),
    laborCategoryId: needString(record.laborCategoryId, `${path}.laborCategoryId`),
    weeklyCapacityHours: weekly,
    ...(daily !== undefined ? { dailyCapacityHours: daily } : {}),
    ...(rate !== undefined ? { hourlyRate: rate } : {}),
    ...(notes ? { notes } : {}),
  };
}

function normalizeCategory(value: unknown, path: string, ids: Set<string>): LaborCategory {
  const record = needRecord(value, path);
  const color = needString(record.color, `${path}.color`);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail(`${path}.color must be a #RRGGBB color.`);
  return {
    id: needId(record.id, `${path}.id`, ids),
    name: needString(record.name, `${path}.name`),
    color,
  };
}

function normalizeStep(value: unknown, path: string): TemplateStep {
  const record = needRecord(value, path);
  const key = needString(record.key, `${path}.key`);
  const dependsOn = needArray(record.dependsOn ?? [], `${path}.dependsOn`).map((item, index) => {
    const dep = needRecord(item, `${path}.dependsOn[${index}]`);
    const typeValue = dep.type ?? 'FS';
    if (typeof typeValue !== 'string' || !DEP_TYPES.includes(typeValue as DependencyType)) {
      fail(`${path}.dependsOn[${index}].type must be FS, SS, FF, or SF.`);
    }
    return {
      stepKey: needString(dep.stepKey, `${path}.dependsOn[${index}].stepKey`),
      type: typeValue as DependencyType,
      lagDays: Math.round(needNumber(dep.lagDays ?? 0, `${path}.dependsOn[${index}].lagDays`, -3650)),
    };
  });
  return {
    key,
    name: needString(record.name, `${path}.name`),
    durationDays: Math.max(1, Math.round(needNumber(record.durationDays, `${path}.durationDays`, 1))),
    hours: needNumber(record.hours, `${path}.hours`),
    laborCategoryId: needString(record.laborCategoryId, `${path}.laborCategoryId`),
    dependsOn,
  };
}

function normalizeTemplate(value: unknown, path: string, ids: Set<string>): TaskTemplate {
  const record = needRecord(value, path);
  const steps = needArray(record.steps, `${path}.steps`).map((item, index) => normalizeStep(item, `${path}.steps[${index}]`));
  const keys = new Set<string>();
  for (const step of steps) {
    if (keys.has(step.key)) fail(`${path} has a duplicate step key "${step.key}".`);
    keys.add(step.key);
  }
  for (const step of steps) {
    for (const dep of step.dependsOn) {
      if (!keys.has(dep.stepKey)) fail(`${path} step "${step.key}" depends on unknown step "${dep.stepKey}".`);
      if (dep.stepKey === step.key) fail(`${path} step "${step.key}" cannot depend on itself.`);
    }
  }
  const deliverables = needArray(record.deliverables ?? [], `${path}.deliverables`).map((item, index) => {
    const deliverable = needRecord(item, `${path}.deliverables[${index}]`);
    const afterStepKey = needString(deliverable.afterStepKey, `${path}.deliverables[${index}].afterStepKey`);
    if (!keys.has(afterStepKey)) fail(`${path} deliverable follows unknown step "${afterStepKey}".`);
    return {
      name: needString(deliverable.name, `${path}.deliverables[${index}].name`),
      afterStepKey,
      offsetDays: Math.round(needNumber(deliverable.offsetDays ?? 0, `${path}.deliverables[${index}].offsetDays`, -3650)),
    };
  });
  return {
    id: needId(record.id, `${path}.id`, ids),
    name: needString(record.name, `${path}.name`),
    summary: typeof record.summary === 'string' ? record.summary : '',
    steps,
    deliverables,
  };
}

function normalizePreset(value: unknown, path: string, ids: Set<string>): ProjectPreset {
  const record = needRecord(value, path);
  const tasks = needArray(record.tasks ?? [], `${path}.tasks`).map((item, index) => {
    const task = needRecord(item, `${path}.tasks[${index}]`);
    const cycle = optionalCycle(task.cycle, `${path}.tasks[${index}].cycle`);
    const dependencies = needArray(task.dependencies ?? [], `${path}.tasks[${index}].dependencies`).map((dep, depIndex) => {
      const link = needRecord(dep, `${path}.tasks[${index}].dependencies[${depIndex}]`);
      const typeValue = link.type ?? 'FS';
      if (typeof typeValue !== 'string' || !DEP_TYPES.includes(typeValue as DependencyType)) {
        fail(`${path}.tasks[${index}].dependencies[${depIndex}].type must be FS, SS, FF, or SF.`);
      }
      return {
        predecessorIndex: Math.round(needNumber(link.predecessorIndex, `${path}.tasks[${index}].dependencies[${depIndex}].predecessorIndex`)),
        type: typeValue as DependencyType,
        lagDays: Math.round(needNumber(link.lagDays ?? 0, `${path}.tasks[${index}].dependencies[${depIndex}].lagDays`, -3650)),
      };
    });
    return {
      name: needString(task.name, `${path}.tasks[${index}].name`),
      laborCategoryId: needString(task.laborCategoryId, `${path}.tasks[${index}].laborCategoryId`),
      offsetDays: Math.round(needNumber(task.offsetDays ?? 0, `${path}.tasks[${index}].offsetDays`, -3650)),
      durationDays: Math.max(1, Math.round(needNumber(task.durationDays, `${path}.tasks[${index}].durationDays`, 1))),
      hours: needNumber(task.hours, `${path}.tasks[${index}].hours`),
      dependencies,
      ...(cycle ? { cycle } : {}),
    };
  });
  tasks.forEach((task, index) => {
    for (const dependency of task.dependencies) {
      if (dependency.predecessorIndex < 0 || dependency.predecessorIndex >= tasks.length || dependency.predecessorIndex === index) {
        fail(`${path}.tasks[${index}] depends on a missing preset task.`);
      }
    }
  });
  const deliverables = needArray(record.deliverables ?? [], `${path}.deliverables`).map((item, index) => {
    const deliverable = needRecord(item, `${path}.deliverables[${index}]`);
    const linked = deliverable.linkedTaskIndex === undefined
      ? undefined
      : Math.round(needNumber(deliverable.linkedTaskIndex, `${path}.deliverables[${index}].linkedTaskIndex`));
    if (linked !== undefined && (linked < 0 || linked >= tasks.length)) {
      fail(`${path}.deliverables[${index}] links to a missing preset task.`);
    }
    return {
      name: needString(deliverable.name, `${path}.deliverables[${index}].name`),
      offsetDays: Math.round(needNumber(deliverable.offsetDays ?? 0, `${path}.deliverables[${index}].offsetDays`, -3650)),
      ...(linked !== undefined ? { linkedTaskIndex: linked } : {}),
    };
  });
  return {
    id: needId(record.id, `${path}.id`, ids),
    name: needString(record.name, `${path}.name`),
    tasks,
    deliverables,
  };
}

function normalizeDrafts(value: unknown): PlanDraft[] {
  const items = needArray(value, 'drafts');
  const seen = new Set<string>();
  return items.map((item, index) => {
    const path = `drafts[${index}]`;
    const record = needRecord(item, path);
    const id = needString(record.id, `${path}.id`);
    if (seen.has(id)) fail(`Duplicate draft id "${id}".`);
    seen.add(id);
    const baseRecord = needRecord(record.base, `${path}.base`);
    if ('drafts' in baseRecord || 'activeDraftId' in baseRecord) fail(`${path}.base must not contain drafts.`);
    const base = validateProgram(baseRecord);
    const edits = needArray(record.edits, `${path}.edits`).map((edit, editIndex) => {
      const parsed = parseDraftEdit(edit, `${path}.edits[${editIndex}]`);
      if (!parsed.ok) fail(parsed.error);
      return parsed.edit;
    });
    const applied = applyDraftEdits(base, edits);
    if (!applied.ok) fail(`${path}.edits could not be applied. ${applied.errors[0]}`);
    let materialized: Program;
    try {
      materialized = validateProgram(stripPlanEnvelope(applied.program));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid plan.';
      fail(`${path}.edits could not be applied. ${message}`);
    }
    return {
      id,
      name: needString(record.name, `${path}.name`),
      createdAt: needString(record.createdAt, `${path}.createdAt`),
      updatedAt: needString(record.updatedAt, `${path}.updatedAt`),
      base: stripPlanEnvelope(base),
      edits: editsFromPlans(base, materialized),
    };
  });
}

export function validatePlanFile(input: unknown): Program {
  const program = validateProgram(input);
  const { planId } = needRecord(input, 'plan');
  program.planId = planId === undefined ? uid('plan') : needString(planId, 'planId');
  return program;
}

export function validateProgram(input: unknown): Program {
  let record: Record<string, unknown>;
  try {
    record = applyPlanMigrations(needRecord(input, 'program'));
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Could not migrate the plan.');
  }
  if (record.schemaVersion !== SCHEMA_VERSION) {
    fail('schemaVersion must be 1 or 2.');
  }
  const ids = new Set<string>();
  const program: Program = {
    schemaVersion: SCHEMA_VERSION,
    id: needId(record.id, 'id', ids),
    name: needString(record.name, 'name'),
    summary: typeof record.summary === 'string' ? record.summary : '',
    laborCategories: needArray(record.laborCategories, 'laborCategories').map((item, index) =>
      normalizeCategory(item, `laborCategories[${index}]`, ids),
    ),
    people: needArray(record.people, 'people').map((item, index) => normalizePerson(item, `people[${index}]`, ids)),
    templates: needArray(record.templates, 'templates').map((item, index) =>
      normalizeTemplate(item, `templates[${index}]`, ids),
    ),
    taskOrders: needArray(record.taskOrders, 'taskOrders').map((item, index) =>
      normalizeTaskOrder(item, `taskOrders[${index}]`, ids),
    ),
    ...(record.presets !== undefined
      ? { presets: needArray(record.presets, 'presets').map((item, index) => normalizePreset(item, `presets[${index}]`, ids)) }
      : {}),
    rules: normalizePlanRules(record.rules, ids),
  };

  const categoryIds = new Set(program.laborCategories.map((category) => category.id));
  const personIds = new Set(program.people.map((person) => person.id));
  const taskIds = new Set<string>();
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) taskIds.add(task.id);
    }
  }

  for (const person of program.people) {
    if (!categoryIds.has(person.laborCategoryId)) {
      fail(`Person "${person.name}" uses unknown labor category "${person.laborCategoryId}".`);
    }
  }
  for (const preset of program.presets ?? []) {
    for (const task of preset.tasks) {
      if (!categoryIds.has(task.laborCategoryId)) {
        fail(`Preset "${preset.name}" task "${task.name}" uses unknown labor category "${task.laborCategoryId}".`);
      }
    }
  }
  for (const template of program.templates) {
    for (const step of template.steps) {
      if (!categoryIds.has(step.laborCategoryId)) {
        fail(`Template "${template.name}" step "${step.name}" uses unknown labor category "${step.laborCategoryId}".`);
      }
    }
  }
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        if (task.laborCategoryId && !categoryIds.has(task.laborCategoryId)) {
          fail(`Task "${task.name}" uses unknown labor category "${task.laborCategoryId}".`);
        }
        for (const assignment of task.assignments) {
          if (!personIds.has(assignment.personId)) {
            fail(`Task "${task.name}" assigns unknown person "${assignment.personId}".`);
          }
        }
        for (const dep of task.dependencies) {
          if (!taskIds.has(dep.predecessorId)) {
            fail(`Task "${task.name}" depends on unknown task "${dep.predecessorId}".`);
          }
        }
      }
      for (const deliverable of project.deliverables) {
        if (deliverable.linkedTaskId && !taskIds.has(deliverable.linkedTaskId)) {
          fail(`Deliverable "${deliverable.name}" links to unknown task "${deliverable.linkedTaskId}".`);
        }
      }
    }
  }

  assertRuleReferences(program);

  const drafts = record.drafts === undefined ? undefined : normalizeDrafts(record.drafts);
  const activeDraftId = optionalString(record.activeDraftId, 'activeDraftId');
  if (activeDraftId && !drafts?.some((draft) => draft.id === activeDraftId)) {
    fail(`activeDraftId does not match a draft.`);
  }
  if (drafts && drafts.length > 0) program.drafts = drafts;
  if (activeDraftId) program.activeDraftId = activeDraftId;

  return program;
}
