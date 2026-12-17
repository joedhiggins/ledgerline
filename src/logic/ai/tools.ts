import { isIsoDate, taskEnd, todayIso } from '../dates';
import {
  createPlanDraft,
  draftReviewTier,
  editsFromPlans,
  materializeDraft,
  planFingerprint,
  stripPlanEnvelope,
  withDraftEdits,
  type PlanDraft,
} from '../draft';
import { autoHours, resolveCycle, isTaskCycle, WORKDAY_RULE } from '../cycle';
import { applyFundsEdit, baselineFigures, previousSunday, taskOrderFigures, type FundsEdit } from '../funds';
import { uid } from '../format';
import { analyzeImpact, type ImpactReport } from '../impact';
import { loadPercent, personWeekLoads, timelineWeeks } from '../load';
import { warningText } from '../messages';
import {
  addDeliverable,
  addLaborCategory,
  addPerson,
  addProject,
  addTask,
  addTaskOrder,
  deleteDeliverable,
  deletePerson,
  deleteProject,
  deleteTask,
  deleteTaskOrder,
  deleteTemplate,
  insertProject,
  shiftDeliverable,
  shiftProject,
  shiftTasks,
  updateDeliverable,
  updateLaborCategory,
  updatePerson,
  updateProgramMeta,
  updateProject,
  updateTask,
  updateTaskOrder,
  type Mutation,
} from '../mutate';
import { loadRuleFindings, type PlanRule, type PlanRuleLoadCheck, type PlanRuleScope } from '../plan-rules';
import { projectFromPreset } from '../presets';
import { allTasks, findDeliverable, findPerson, findProject, findTask, findTaskOrder, plannedHours as sumHours } from '../tree';
import { validateProgram } from '../validate';
import type { Assignment, Deliverable, Dependency, DependencyType, Person, Program, Task, TaskOrderFunds } from '../../types';
import { draftConfirmReasons } from './confirm';
import type { ToolDefinition } from './loop';

export const AI_DRAFT_NAME = 'AI draft';
const PAGE_DEFAULT = 15;
const PAGE_MAX = 25;

export interface AiSession {
  committed: Program;
  draft: PlanDraft | null;
}

export interface ToolOutcome {
  content: string;
  draft: PlanDraft | null;
  changed: boolean;
}

const pageProps = {
  page: { type: 'integer', description: 'Page number, starting at 1.' },
  pageSize: { type: 'integer', description: 'Page size from 1 to 25. Default 15.' },
};

function fn(name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDefinition {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required },
    },
  };
}

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });

const scopeProps = {
  projectId: str('Limit to this project.'),
  taskOrderId: str('Limit to this task order.'),
};

export const TOOLS: ToolDefinition[] = [
  fn('get_plan_summary', 'Counts, ceilings, and whether a draft is open.', {}),
  fn('list_task_orders', 'Task orders, one page at a time.', pageProps),
  fn('get_task_order', 'One task order, its projects, and hour and funds figures.', { taskOrderId: str('Task order id.') }, ['taskOrderId']),
  fn('list_projects', 'Projects, optionally inside one task order.', { ...pageProps, taskOrderId: str('Limit to this task order.') }),
  fn('get_project', 'One project with its tasks and deliverables summarized.', { projectId: str('Project id.') }, ['projectId']),
  fn('list_tasks', 'Filter tasks by assigned person, project or task order. Request compact assignments with includeAssignments.', {
    ...pageProps,
    ...scopeProps,
    pageSize: { type: 'integer', description: 'Default 15, maximum 25 or 100 with a filter.' },
    personId: str('Assigned person id.'),
    includeAssignments: { type: 'boolean' },
  }),
  fn('get_task', 'One task, including assignments, dependencies, and notes.', { taskId: str('Task id.') }, ['taskId']),
  fn('list_deliverables', 'Deliverables, optionally inside one project.', { ...pageProps, projectId: str('Limit to this project.') }),
  fn('list_people', 'People, with capacity and a short note.', pageProps),
  fn('get_person', 'One person, including the full note.', { personId: str('Person id.') }, ['personId']),
  fn('list_notes', 'Person notes and task notes that have text.', pageProps),
  fn('list_rules', 'Plan rules, including ones that are turned off.', {}),
  fn('list_labor_categories', 'Labor categories.', {}),
  fn('list_templates', 'Project templates that can be applied.', {}),
  fn('list_presets', 'Project presets that can be applied.', {}),
  fn('get_load', 'Filter by person, project or task order. Request compact summaries first (default with personId, averages active weeks). Set compact false for weekly rows.', {
    ...pageProps,
    ...scopeProps,
    compact: { type: 'boolean' },
    personId: str('Limit to this person.'),
    from: str('First week YYYY-MM-DD, inclusive.'),
    to: str('Last week YYYY-MM-DD, inclusive.'),
  }),
  fn('validate_plan', 'Validator, impact versus the committed plan, and plan-rule findings for the draft.', {}),
  fn('slide_tasks', 'Move tasks by a number of days. Tight successors follow. Writes a draft.', {
    taskIds: { type: 'array', items: { type: 'string' }, description: 'Task ids.' },
    deltaDays: num('Whole days. Negative moves earlier.'),
  }, ['taskIds', 'deltaDays']),
  fn('slide_project', 'Move every task and linked deliverable in a project. Writes a draft.', {
    projectId: str('Project id.'),
    deltaDays: num('Whole days. Negative moves earlier.'),
  }, ['projectId', 'deltaDays']),
  fn('slide_deliverable', 'Move one deliverable by a number of days. Writes a draft.', {
    deliverableId: str('Deliverable id.'),
    deltaDays: num('Whole days.'),
  }, ['deliverableId', 'deltaDays']),
  fn('set_task_fields', 'Change task name, dates, hours, cycle, category, or notes. Set recalcHours true without hours to apply workday rules after date or cycle changes. Assigned hours remain the minimum. Writes a draft.', {
    recalcHours: { type: 'boolean' },
    taskId: str('Task id.'),
    name: str('New name.'),
    start: str('YYYY-MM-DD.'),
    durationDays: num('Calendar days, at least 1.'),
    hours: num('Planned hours, zero or more.'),
    laborCategoryId: str('Labor category id.'),
    cycle: str('planning, reporting, execution, or other. Empty clears it.'),
    notes: str('Task note. Empty clears it.'),
  }, ['taskId']),
  fn('reassign_people', 'Move assignments in one draft across all tasks or the given scope. Use two mirrored changes to swap simultaneously. Target hours merge.', {
    ...scopeProps,
    taskIds: { type: 'array', items: { type: 'string' } },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { fromPersonId: str('Source person.'), toPersonId: str('Target person.') },
        required: ['fromPersonId', 'toPersonId'],
      },
    },
  }, ['changes']),
  fn('set_assignments', 'Replace who is staffed on a task and their hours. Writes a draft.', {
    taskId: str('Task id.'),
    assignments: {
      type: 'array',
      items: {
        type: 'object',
        properties: { personId: str('Person id.'), hours: num('Hours for this person.') },
        required: ['personId', 'hours'],
      },
    },
  }, ['taskId', 'assignments']),
  fn('set_dependencies', 'Replace a task\'s dependencies. Writes a draft.', {
    taskId: str('Task id.'),
    dependencies: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          predecessorId: str('Predecessor task id.'),
          type: str('FS, SS, FF, or SF.'),
          lagDays: num('Lag in calendar days. Negative is lead.'),
        },
        required: ['predecessorId', 'type'],
      },
    },
  }, ['taskId', 'dependencies']),
  fn('add_task', 'Add a task to a project. Writes a draft.', {
    projectId: str('Project id.'),
    name: str('Task name.'),
    start: str('YYYY-MM-DD.'),
    durationDays: num('Calendar days.'),
    hours: num('Planned hours.'),
    laborCategoryId: str('Labor category id.'),
    cycle: str('Optional cycle.'),
    notes: str('Optional note.'),
  }, ['projectId', 'name', 'start', 'durationDays']),
  fn('remove_task', 'Remove a task. Writes a draft.', { taskId: str('Task id.') }, ['taskId']),
  fn('add_deliverable', 'Add a deliverable. Writes a draft.', {
    projectId: str('Project id.'),
    name: str('Deliverable name.'),
    date: str('YYYY-MM-DD.'),
    linkedTaskId: str('Optional task the date should follow.'),
  }, ['projectId', 'name', 'date']),
  fn('set_deliverable', 'Change a deliverable name, date, or linked task. Writes a draft.', {
    deliverableId: str('Deliverable id.'),
    name: str('New name.'),
    date: str('YYYY-MM-DD.'),
    linkedTaskId: str('Task id. Empty clears the link.'),
  }, ['deliverableId']),
  fn('remove_deliverable', 'Remove a deliverable. Writes a draft.', { deliverableId: str('Deliverable id.') }, ['deliverableId']),
  fn('add_project', 'Add a project, optionally from a template. Writes a draft.', {
    taskOrderId: str('Task order id.'),
    name: str('Project name.'),
    popStart: str('Period start YYYY-MM-DD.'),
    popEnd: str('Period end YYYY-MM-DD.'),
    code: str('Short code. A code is chosen from the name when omitted.'),
    summary: str('Short summary.'),
    ceilingHours: num('Hour ceiling.'),
    fundedHours: num('Funded hours.'),
    start: str('Template anchor date YYYY-MM-DD.'),
    templateId: str('Template id to copy tasks from.'),
  }, ['taskOrderId', 'name', 'popStart', 'popEnd']),
  fn('add_project_from_preset', 'Add a project from a preset. Writes a draft.', {
    taskOrderId: str('Task order id.'),
    presetId: str('Preset id.'),
    name: str('Project name.'),
    start: str('Anchor date YYYY-MM-DD.'),
    code: str('Short code.'),
    summary: str('Short summary.'),
  }, ['taskOrderId', 'presetId', 'name', 'start']),
  fn('set_project', 'Change project fields, or move it to another task order. Writes a draft.', {
    projectId: str('Project id.'),
    name: str('Name.'),
    code: str('Code.'),
    summary: str('Summary.'),
    popStart: str('YYYY-MM-DD.'),
    popEnd: str('YYYY-MM-DD.'),
    ceilingHours: num('Hour ceiling.'),
    fundedHours: num('Funded hours.'),
    taskOrderId: str('Move the project to this task order.'),
  }, ['projectId']),
  fn('remove_project', 'Remove a project. The review requires an extra confirm. Writes a draft.', { projectId: str('Project id.') }, ['projectId']),
  fn('add_task_order', 'Add an empty task order. Writes a draft.', {
    number: str('Task order number.'),
    title: str('Title.'),
    popStart: str('YYYY-MM-DD.'),
    popEnd: str('YYYY-MM-DD.'),
    pws: str('Short statement. Defaults to the title.'),
    ceilingHours: num('Hour ceiling.'),
    fundedHours: num('Funded hours.'),
  }, ['number', 'title', 'popStart', 'popEnd']),
  fn('set_task_order', 'Change a task order, including funds. Writes a draft.', {
    taskOrderId: str('Task order id.'),
    number: str('Number.'),
    title: str('Title.'),
    pws: str('Statement.'),
    popStart: str('YYYY-MM-DD.'),
    popEnd: str('YYYY-MM-DD.'),
    ceilingHours: num('Hour ceiling.'),
    fundedHours: num('Funded hours.'),
    funds: {
      type: 'object',
      description: 'Funds edits. Omit to leave funds unchanged. Send only the fields to change: ceiling, fee, expended, asOf. Spendable = ceiling - fee; projected balance = spendable - expended - forecast after the baseline date.',
      properties: {
        ceiling: num('Ceiling (funded cost plus fee).'),
        fee: num('Fee.'),
        expended: num('Expended as of the baseline date (invoiced plus incurred not billed).'),
        asOf: str('Baseline as-of date, YYYY-MM-DD. Forecast counts assigned hours after this date.'),
        fundedCost: num('Legacy: funded cost (spendable). Use ceiling instead.'),
        fundedFee: num('Legacy: funded fee. Use fee instead.'),
        invoiced: num('Legacy: invoiced.'),
        incurredNotBilled: num('Legacy: incurred and not billed.'),
      },
    },
  }, ['taskOrderId']),
  fn('remove_task_order', 'Remove a task order. The review requires an extra confirm. Writes a draft.', { taskOrderId: str('Task order id.') }, ['taskOrderId']),
  fn('add_person', 'Add a person. Writes a draft.', {
    name: str('Name.'),
    laborCategoryId: str('Labor category id.'),
    weeklyCapacityHours: num('Hours in a week.'),
    dailyCapacityHours: num('Hours on one weekday.'),
    hourlyRate: num('Fully burdened rate.'),
    notes: str('Planning note.'),
  }, ['name', 'laborCategoryId', 'weeklyCapacityHours']),
  fn('set_person', 'Change a person, including notes. Writes a draft.', {
    personId: str('Person id.'),
    name: str('Name.'),
    laborCategoryId: str('Labor category id.'),
    weeklyCapacityHours: num('Weekly capacity.'),
    dailyCapacityHours: num('Weekday capacity. Null clears it.'),
    hourlyRate: num('Fully burdened rate. Null clears it.'),
    notes: str('Note. Empty clears it.'),
  }, ['personId']),
  fn('remove_person', 'Remove a person and their assignments. Writes a draft.', { personId: str('Person id.') }, ['personId']),
  fn('add_labor_category', 'Add a labor category. Writes a draft.', {
    name: str('Name.'),
    color: str('#RRGGBB color.'),
  }, ['name', 'color']),
  fn('set_labor_category', 'Change a labor category name or color. Writes a draft.', {
    categoryId: str('Category id.'),
    name: str('Name.'),
    color: str('#RRGGBB.'),
  }, ['categoryId']),
  fn('remove_labor_category', 'Remove a labor category that nothing still uses. Writes a draft.', { categoryId: str('Category id.') }, ['categoryId']),
  fn('add_rule', 'Add a plan rule. Writes a draft.', {
    text: str('The rule, in plain language.'),
    enabled: { type: 'boolean', description: 'Defaults to true.' },
    scope: {
      type: 'object',
      properties: {
        kind: str('person, project, or taskOrder.'),
        personId: str('When kind is person.'),
        projectId: str('When kind is project.'),
        taskOrderId: str('When kind is taskOrder.'),
      },
      required: ['kind'],
    },
    maxLoadPercent: num('Optional weekly load cap for the people in scope.'),
  }, ['text']),
  fn('set_rule', 'Change a plan rule. Writes a draft.', {
    ruleId: str('Rule id.'),
    text: str('Rule text.'),
    enabled: { type: 'boolean' },
  }, ['ruleId']),
  fn('remove_rule', 'Remove a plan rule. Writes a draft.', { ruleId: str('Rule id.') }, ['ruleId']),
  fn('set_plan_fields', 'Change the plan name or summary. Writes a draft.', {
    name: str('Plan name.'),
    summary: str('Plan summary.'),
  }),
  fn('remove_template', 'Remove a template. Writes a draft. Does not change projects already created from it.', { templateId: str('Template id.') }, ['templateId']),
  fn('remove_preset', 'Remove a preset. Writes a draft. Does not change projects already created from it.', { presetId: str('Preset id.') }, ['presetId']),
];

export function sessionWorking(session: AiSession): Program {
  if (!session.draft) return stripPlanEnvelope(session.committed);
  const applied = materializeDraft(session.draft);
  return applied.ok ? applied.program : stripPlanEnvelope(session.committed);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(args: Record<string, unknown>, key: string): string | null {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberOf(args: Record<string, unknown>, key: string): number | null {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function scopedProgram(program: Program, args: Record<string, unknown>): Program {
  const orderId = text(args, 'taskOrderId');
  const projectId = text(args, 'projectId');
  if (!orderId && !projectId) return program;
  const taskOrders = program.taskOrders
    .filter(order => !orderId || order.id === orderId)
    .map(order => ({ ...order, projects: order.projects.filter(project => !projectId || project.id === projectId) }));
  return { ...program, taskOrders };
}

function pageArgs(args: Record<string, unknown>, max = PAGE_MAX): { page: number; pageSize: number } {
  const page = Math.max(1, Math.floor(numberOf(args, 'page') ?? 1));
  const pageSize = Math.min(max, Math.max(1, Math.floor(numberOf(args, 'pageSize') ?? PAGE_DEFAULT)));
  return { page, pageSize };
}

function pageOf<T>(items: T[], args: Record<string, unknown>, max = PAGE_MAX): { page: number; pageSize: number; total: number; nextPage: number | null; items: T[] } {
  const { page, pageSize } = pageArgs(args, max);
  const start = (page - 1) * pageSize;
  return {
    page,
    pageSize,
    total: items.length,
    nextPage: start + pageSize < items.length ? page + 1 : null,
    items: items.slice(start, start + pageSize),
  };
}

function clip(value: string | undefined, max = 160): string | undefined {
  if (!value) return undefined;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}...`;
}

function fail(session: AiSession, error: string): ToolOutcome {
  return { content: JSON.stringify({ ok: false, error }), draft: session.draft, changed: false };
}

function okRead(payload: unknown): ToolOutcome {
  return { content: JSON.stringify({ ok: true, ...((payload && typeof payload === 'object') ? payload as object : { value: payload }) }), draft: null, changed: false };
}

function deltaDays(args: Record<string, unknown>): number | null {
  const value = numberOf(args, 'deltaDays');
  if (value === null || !Number.isInteger(value) || value === 0 || Math.abs(value) > 400) return null;
  return value;
}

function requireArgs(args: unknown): Record<string, unknown> | null {
  return asRecord(args) ?? (args == null ? {} : null);
}

function taskSummary(program: Program, taskId: string) {
  const located = findTask(program, taskId);
  if (!located) return null;
  const task = located.task;
  return {
    id: task.id,
    name: task.name,
    projectId: located.project.id,
    projectName: located.project.name,
    taskOrderId: located.taskOrder.id,
    taskOrderNumber: located.taskOrder.number,
    start: task.start,
    end: taskEnd(task.start, task.durationDays),
    durationDays: task.durationDays,
    hours: task.hours,
    cycle: task.cycle,
    laborCategoryId: task.laborCategoryId,
    assignmentCount: task.assignments.length,
    dependencyCount: task.dependencies.length,
  };
}

function impactBrief(report: ImpactReport) {
  return {
    summary: report.action,
    warningCount: report.warnings.length,
    warnings: report.warnings.slice(0, 6).map((warning) => warningText(warning)),
    moveCount: report.moves.length,
    moves: report.moves.slice(0, 5).map((move) => ({
      id: move.taskId,
      name: move.name,
      from: move.from,
      to: move.to,
      direct: move.direct,
    })),
    deliverableMoveCount: report.deliverableMoves.length,
  };
}

function draftBrief(draft: PlanDraft) {
  return {
    draftId: draft.id,
    draftName: draft.name,
    changes: draft.edits.length,
    review: draftReviewTier(draft),
    needsConfirm: draftConfirmReasons(draft).length > 0,
    confirmReasons: draftConfirmReasons(draft),
  };
}

function commitProgram(
  session: AiSession,
  next: Program,
  action: string,
  mutation?: Pick<Mutation, 'directIds' | 'requestedStarts' | 'stable' | 'cycles'>,
): ToolOutcome {
  const before = sessionWorking(session);
  let checked: Program;
  try {
    checked = validateProgram(structuredClone(stripPlanEnvelope(next)));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'That edit is not a valid plan.';
    return fail(session, message);
  }
  if (planFingerprint(before) === planFingerprint(checked)) {
    return {
      content: JSON.stringify({ ok: true, changed: false, summary: action || 'No change.', ...(session.draft ? draftBrief(session.draft) : {}) }),
      draft: session.draft,
      changed: false,
    };
  }
  const base = session.draft?.base ?? stripPlanEnvelope(session.committed);
  const edits = editsFromPlans(base, checked);
  const saved = session.draft
    ? withDraftEdits({ ...session.draft, edits: [] }, edits)
    : (() => {
        const created = createPlanDraft(stripPlanEnvelope(session.committed), AI_DRAFT_NAME, edits);
        if (!created.ok) return created;
        const applied = materializeDraft(created.draft);
        if (!applied.ok) return applied;
        return { ok: true as const, draft: created.draft, program: applied.program };
      })();
  if (!saved.ok) return fail(session, saved.errors.join(' '));
  const report = analyzeImpact(
    before,
    saved.program,
    action,
    mutation?.directIds ?? new Set<string>(),
    mutation?.requestedStarts ?? new Map<string, string>(),
    mutation?.stable ?? true,
    mutation?.cycles ?? [],
  );
  const findings = loadRuleFindings(saved.program).slice(0, 6).map((finding) => ({
    ruleId: finding.ruleId,
    personId: finding.personId,
    personName: finding.personName,
    peakPercent: Math.round(finding.peakPercent),
    peakWeek: finding.peakWeek,
    maxPercent: finding.maxPercent,
  }));
  return {
    content: JSON.stringify({
      ok: true,
      changed: true,
      ...draftBrief(saved.draft),
      ...impactBrief(report),
      ruleFindings: findings,
    }),
    draft: saved.draft,
    changed: true,
  };
}

function commitMutation(session: AiSession, mutation: Mutation, missing: string): ToolOutcome {
  if (!mutation.action) return fail(session, missing);
  return commitProgram(session, mutation.program, mutation.action, mutation);
}

function parseAssignments(value: unknown): Assignment[] | null {
  if (!Array.isArray(value)) return null;
  const assignments: Assignment[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record || typeof record.personId !== 'string' || typeof record.hours !== 'number') return null;
    assignments.push({ personId: record.personId.trim(), hours: record.hours });
  }
  return assignments;
}

function parseDependencies(value: unknown): Dependency[] | null {
  if (!Array.isArray(value)) return null;
  const dependencies: Dependency[] = [];
  for (const item of value) {
    const record = asRecord(item);
    const type = record && typeof record.type === 'string' ? record.type : '';
    if (!record || typeof record.predecessorId !== 'string' || !['FS', 'SS', 'FF', 'SF'].includes(type)) return null;
    const lag = typeof record.lagDays === 'number' ? record.lagDays : 0;
    dependencies.push({ predecessorId: record.predecessorId.trim(), type: type as DependencyType, lagDays: lag });
  }
  return dependencies;
}

function parseScope(value: unknown): PlanRuleScope | undefined | null {
  if (value === undefined) return undefined;
  const record = asRecord(value);
  if (!record || typeof record.kind !== 'string') return null;
  if (record.kind === 'person' && typeof record.personId === 'string' && record.personId.trim()) {
    return { kind: 'person', personId: record.personId.trim() };
  }
  if (record.kind === 'project' && typeof record.projectId === 'string' && record.projectId.trim()) {
    return { kind: 'project', projectId: record.projectId.trim() };
  }
  if (record.kind === 'taskOrder' && typeof record.taskOrderId === 'string' && record.taskOrderId.trim()) {
    return { kind: 'taskOrder', taskOrderId: record.taskOrderId.trim() };
  }
  return null;
}

function parseFunds(value: unknown): TaskOrderFunds | null {
  const record = asRecord(value);
  if (!record) return null;
  const fundedCost = record.fundedCost;
  const fundedFee = record.fundedFee;
  const invoiced = record.invoiced;
  const incurredNotBilled = record.incurredNotBilled;
  const asOf = record.asOf;
  if (typeof fundedCost !== 'number' || typeof fundedFee !== 'number' || typeof invoiced !== 'number' || typeof incurredNotBilled !== 'number') {
    return null;
  }
  if (typeof asOf !== 'string' || !isIsoDate(asOf)) return null;
  return { fundedCost, fundedFee, invoiced, incurredNotBilled, asOf };
}

function suggestCode(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PRJ';
  if (parts.length === 1) return parts[0]!.slice(0, 4).toUpperCase();
  return parts.map((part) => part[0] ?? '').join('').slice(0, 6).toUpperCase();
}

export function executeTool(session: AiSession, name: string, rawArgs: unknown): ToolOutcome {
  const args = requireArgs(rawArgs);
  if (!args) return fail(session, 'Tool arguments must be an object.');
  const working = sessionWorking(session);
  const read = (payload: unknown): ToolOutcome => ({ ...okRead(payload), draft: session.draft });

  switch (name) {
    case 'get_plan_summary': {
      const tasks = allTasks(working);
      return read({
        id: working.id,
        name: working.name,
        workdayRule: WORKDAY_RULE,
        summary: clip(working.summary, 280),
        taskOrders: working.taskOrders.length,
        projects: working.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.projects.length, 0),
        tasks: tasks.length,
        people: working.people.length,
        rules: working.rules?.length ?? 0,
        plannedHours: sumHours(tasks),
        ceilingHours: working.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.ceilingHours, 0),
        draft: session.draft ? draftBrief(session.draft) : null,
      });
    }
    case 'list_task_orders':
      return read(pageOf(working.taskOrders.map((taskOrder) => ({
        id: taskOrder.id,
        number: taskOrder.number,
        title: taskOrder.title,
        popStart: taskOrder.popStart,
        popEnd: taskOrder.popEnd,
        ceilingHours: taskOrder.ceilingHours,
        fundedHours: taskOrder.fundedHours,
        plannedHours: sumHours(taskOrder.projects.flatMap((project) => project.tasks)),
        projects: taskOrder.projects.length,
      })), args));
    case 'get_task_order': {
      const id = text(args, 'taskOrderId');
      const taskOrder = id ? findTaskOrder(working, id) : null;
      if (!taskOrder) return fail(session, 'Task order was not found.');
      const figures = taskOrder.funds ? taskOrderFigures(working, taskOrder) : null;
      return read({
        id: taskOrder.id,
        number: taskOrder.number,
        title: taskOrder.title,
        pws: clip(taskOrder.pws, 400),
        popStart: taskOrder.popStart,
        popEnd: taskOrder.popEnd,
        ceilingHours: taskOrder.ceilingHours,
        fundedHours: taskOrder.fundedHours,
        plannedHours: sumHours(taskOrder.projects.flatMap((project) => project.tasks)),
        funds: figures
          ? (() => {
            const b = baselineFigures(working, taskOrder);
            return {
              asOf: b.asOf,
              ceiling: b.ceiling,
              fee: b.fee,
              spendable: b.spendable,
              expended: b.expended,
              remaining: b.remaining,
              forecastAfter: b.forecastAfter,
              projected: b.projected,
            };
          })()
          : null,
        projects: taskOrder.projects.map((project) => ({
          id: project.id,
          name: project.name,
          code: project.code,
          popStart: project.popStart,
          popEnd: project.popEnd,
          tasks: project.tasks.length,
          plannedHours: sumHours(project.tasks),
        })),
      });
    }
    case 'list_projects': {
      const taskOrderId = text(args, 'taskOrderId');
      const projects = working.taskOrders.flatMap((taskOrder) => {
        if (taskOrderId && taskOrder.id !== taskOrderId) return [];
        return taskOrder.projects.map((project) => ({
          id: project.id,
          name: project.name,
          code: project.code,
          taskOrderId: taskOrder.id,
          taskOrderNumber: taskOrder.number,
          popStart: project.popStart,
          popEnd: project.popEnd,
          tasks: project.tasks.length,
          plannedHours: sumHours(project.tasks),
          ceilingHours: project.ceilingHours,
        }));
      });
      return read(pageOf(projects, args));
    }
    case 'get_project': {
      const id = text(args, 'projectId');
      const located = id ? findProject(working, id) : null;
      if (!located) return fail(session, 'Project was not found.');
      return read({
        id: located.project.id,
        name: located.project.name,
        code: located.project.code,
        summary: clip(located.project.summary, 400),
        taskOrderId: located.taskOrder.id,
        taskOrderNumber: located.taskOrder.number,
        popStart: located.project.popStart,
        popEnd: located.project.popEnd,
        ceilingHours: located.project.ceilingHours,
        fundedHours: located.project.fundedHours,
        plannedHours: sumHours(located.project.tasks),
        tasks: located.project.tasks.map((task) => taskSummary(working, task.id)),
        deliverables: located.project.deliverables.map((deliverable) => ({
          id: deliverable.id,
          name: deliverable.name,
          date: deliverable.date,
          linkedTaskId: deliverable.linkedTaskId,
        })),
      });
    }
    case 'list_tasks': {
      const personId = text(args, 'personId');
      const scoped = scopedProgram(working, args);
      const tasks = allTasks(scoped).filter(task => !personId || task.assignments.some(a => a.personId === personId));
      const page = pageOf(tasks, args, personId || scoped !== working ? 100 : PAGE_MAX);
      const items = page.items.map(task => ({
        ...taskSummary(working, task.id),
        assignments: args.includeAssignments === true ? task.assignments.map(({ personId, hours }) => ({ personId, hours })) : undefined,
      }));
      return read({ ...page, items });
    }
    case 'get_task': {
      const id = text(args, 'taskId');
      const located = id ? findTask(working, id) : null;
      if (!located) return fail(session, 'Task was not found.');
      const task = located.task;
      return read({
        ...taskSummary(working, task.id),
        notes: clip(task.notes, 2000),
        assignments: task.assignments.map((assignment) => ({
          personId: assignment.personId,
          personName: findPerson(working, assignment.personId)?.name ?? assignment.personId,
          hours: assignment.hours,
        })),
        dependencies: task.dependencies,
      });
    }
    case 'list_deliverables': {
      const projectId = text(args, 'projectId');
      const rows = working.taskOrders.flatMap((taskOrder) => taskOrder.projects.flatMap((project) => {
        if (projectId && project.id !== projectId) return [];
        return project.deliverables.map((deliverable) => ({
          id: deliverable.id,
          name: deliverable.name,
          date: deliverable.date,
          projectId: project.id,
          projectName: project.name,
          linkedTaskId: deliverable.linkedTaskId,
        }));
      }));
      return read(pageOf(rows, args));
    }
    case 'list_people':
      return read(pageOf(working.people.map((person) => ({
        id: person.id,
        name: person.name,
        laborCategoryId: person.laborCategoryId,
        weeklyCapacityHours: person.weeklyCapacityHours,
        dailyCapacityHours: person.dailyCapacityHours,
        note: clip(person.notes, 120),
      })), args));
    case 'get_person': {
      const id = text(args, 'personId');
      const person = id ? findPerson(working, id) : null;
      if (!person) return fail(session, 'Person was not found.');
      return read({ ...person, notes: clip(person.notes, 2000) });
    }
    case 'list_notes': {
      const rows = [
        ...working.people.filter((person) => person.notes?.trim()).map((person) => ({
          kind: 'person' as const,
          id: person.id,
          name: person.name,
          note: clip(person.notes, 240),
        })),
        ...allTasks(working).filter((task) => task.notes?.trim()).map((task) => ({
          kind: 'task' as const,
          id: task.id,
          name: task.name,
          note: clip(task.notes, 240),
        })),
      ];
      return read(pageOf(rows, args));
    }
    case 'list_rules':
      return read({
        rules: (working.rules ?? []).map((rule) => ({
          id: rule.id,
          text: clip(rule.text, 400),
          enabled: rule.enabled,
          scope: rule.scope,
          check: rule.check,
        })),
      });
    case 'list_labor_categories':
      return read({ categories: working.laborCategories.map((category) => ({ id: category.id, name: category.name, color: category.color })) });
    case 'list_templates':
      return read({
        templates: working.templates.map((template) => ({
          id: template.id,
          name: template.name,
          summary: clip(template.summary, 160),
          steps: template.steps.length,
        })),
      });
    case 'list_presets':
      return read({
        presets: (working.presets ?? []).map((preset) => ({
          id: preset.id,
          name: preset.name,
          tasks: preset.tasks.length,
          deliverables: preset.deliverables.length,
        })),
      });
    case 'get_load': {
      const personId = text(args, 'personId');
      const from = text(args, 'from');
      const to = text(args, 'to');
      if (from && !isIsoDate(from)) return fail(session, 'from must be YYYY-MM-DD.');
      if (to && !isIsoDate(to)) return fail(session, 'to must be YYYY-MM-DD.');
      const loads = personWeekLoads(scopedProgram(working, args), timelineWeeks(working));
      const compact = args.compact ?? Boolean(personId);
      const summaries = [];
      const rows = [];
      for (const person of working.people) {
        if (personId && person.id !== personId) continue;
        const cells = loads.get(person.id);
        let peakPercent = 0;
        let peakWeek = null;
        let weeksOver100 = 0;
        let total = 0;
        let weeks = 0;
        for (const [week, cell] of cells ?? []) {
          if (cell.hours <= 0) continue;
          if (from && week < from) continue;
          if (to && week > to) continue;
          const percent = loadPercent(cell.hours, person.weeklyCapacityHours);
          if (compact) {
            if (percent > peakPercent) {
              peakPercent = percent;
              peakWeek = week;
            }
            if (percent > 100) weeksOver100++;
            total += percent;
            weeks++;
            continue;
          }
          rows.push({
            personId: person.id,
            personName: person.name,
            week,
            hours: cell.hours,
            percent: Math.round(percent),
            tasks: cell.tasks.slice(0, 3).map((item) => ({ id: item.taskId, name: item.taskName, hours: item.hours })),
          });
        }
        if (compact) summaries.push({
          personId: person.id, personName: person.name, peakPercent: Math.round(peakPercent),
          peakWeek, weeksOver100, avgPercent: weeks ? Math.round(total / weeks) : 0,
        });
      }
      if (compact) return read(pageOf(summaries, args));
      rows.sort((a, b) => a.week.localeCompare(b.week) || a.personName.localeCompare(b.personName));
      return read(pageOf(rows, args));
    }
    case 'validate_plan': {
      let checked: Program;
      try {
        checked = validateProgram(structuredClone(working));
      } catch (error) {
        return fail(session, error instanceof Error ? error.message : 'The plan is not valid.');
      }
      const report = analyzeImpact(stripPlanEnvelope(session.committed), checked, 'Draft', new Set(), new Map(), true, []);
      return read({
        valid: true,
        ...(session.draft ? draftBrief(session.draft) : { changes: 0, review: 'small', needsConfirm: false, confirmReasons: [] }),
        ...impactBrief(report),
        ruleFindings: loadRuleFindings(checked).slice(0, 8).map((finding) => ({
          ruleId: finding.ruleId,
          personName: finding.personName,
          peakPercent: Math.round(finding.peakPercent),
          maxPercent: finding.maxPercent,
        })),
      });
    }
    case 'slide_tasks': {
      const ids = Array.isArray(args.taskIds) ? args.taskIds.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : null;
      const delta = deltaDays(args);
      if (!ids || ids.length === 0 || delta === null) return fail(session, 'taskIds and a non-zero whole-day deltaDays are required.');
      return commitMutation(session, shiftTasks(working, ids, delta), 'One or more tasks were not found.');
    }
    case 'slide_project': {
      const projectId = text(args, 'projectId');
      const delta = deltaDays(args);
      if (!projectId || delta === null) return fail(session, 'projectId and a non-zero whole-day deltaDays are required.');
      return commitMutation(session, shiftProject(working, projectId, delta), 'Project was not found.');
    }
    case 'slide_deliverable': {
      const deliverableId = text(args, 'deliverableId');
      const delta = deltaDays(args);
      if (!deliverableId || delta === null) return fail(session, 'deliverableId and a non-zero whole-day deltaDays are required.');
      return commitMutation(session, shiftDeliverable(working, deliverableId, delta), 'Deliverable was not found.');
    }
    case 'set_task_fields': {
      const taskId = text(args, 'taskId');
      if (!taskId || !findTask(working, taskId)) return fail(session, 'Task was not found.');
      const patch: Partial<Task> = {};
      const name = text(args, 'name');
      if (name) patch.name = name;
      const start = text(args, 'start');
      if (args.start !== undefined) {
        if (!start || !isIsoDate(start)) return fail(session, 'start must be YYYY-MM-DD.');
        patch.start = start;
      }
      if (args.durationDays !== undefined) {
        const duration = numberOf(args, 'durationDays');
        if (duration === null || duration < 1) return fail(session, 'durationDays must be at least 1.');
        patch.durationDays = Math.round(duration);
      }
      if (args.hours !== undefined) {
        const hours = numberOf(args, 'hours');
        if (hours === null || hours < 0) return fail(session, 'hours must be zero or more.');
        patch.hours = hours;
      }
      const category = text(args, 'laborCategoryId');
      if (category || args.laborCategoryId === '') patch.laborCategoryId = category ?? '';
      if (args.cycle !== undefined) {
        if (args.cycle === '' || args.cycle === null) patch.cycle = undefined;
        else if (typeof args.cycle === 'string' && isTaskCycle(args.cycle)) patch.cycle = args.cycle;
        else return fail(session, 'cycle must be planning, reporting, execution, or other.');
      }
      if (args.recalcHours === true && args.hours === undefined && ('start' in patch || 'durationDays' in patch || 'cycle' in patch)) {
        const next = { ...findTask(working, taskId)!.task, ...patch };
        patch.hours = autoHours(next.start, next.durationDays, resolveCycle(next)).hours;
      }
      if (args.notes !== undefined) patch.notes = typeof args.notes === 'string' ? args.notes : '';
      if (Object.keys(patch).length === 0) return fail(session, 'Provide a field to change.');
      return commitMutation(session, updateTask(working, taskId, patch), 'Task was not found.');
    }
    case 'reassign_people': {
      if (!Array.isArray(args.changes) || !args.changes.length) return fail(session, 'Provide changes.');
      const targets = new Map<string, string>();
      for (const value of args.changes) {
        const change = asRecord(value);
        const from = change && text(change, 'fromPersonId');
        const to = change && text(change, 'toPersonId');
        if (!from || !to || !findPerson(working, from) || !findPerson(working, to)) return fail(session, 'Unknown person.');
        if (targets.has(from)) return fail(session, 'Each source person must appear once.');
        targets.set(from, to);
      }
      for (const key of ['projectId', 'taskOrderId']) {
        if (args[key] !== undefined && !text(args, key)) return fail(session, 'Invalid scope.');
      }
      const ids = args.taskIds;
      if (ids !== undefined && (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !findTask(working, id)))) {
        return fail(session, 'Invalid taskIds.');
      }
      const program = structuredClone(working);
      const directIds = new Set<string>();
      for (const task of allTasks(scopedProgram(program, args))) {
        if (ids && !ids.includes(task.id)) continue;
        if (!task.assignments.some(a => targets.has(a.personId))) continue;
        const hours = new Map<string, number>();
        for (const assignment of task.assignments) {
          const id = targets.get(assignment.personId) ?? assignment.personId;
          hours.set(id, (hours.get(id) ?? 0) + assignment.hours);
        }
        if (task.assignments.every(a => hours.get(a.personId) === a.hours)) continue;
        task.assignments = Array.from(hours, ([personId, hours]) => ({ personId, hours }));
        directIds.add(task.id);
      }
      if (!directIds.size) return read({ tasksChanged: 0, taskIds: [] });
      const result = commitMutation(session, {
        program, action: 'Reassign people', directIds, requestedStarts: new Map(), stable: true, cycles: [],
      }, 'Could not reassign people.');
      if (!result.changed) return result;
      return { ...result, content: JSON.stringify({
        ...JSON.parse(result.content), tasksChanged: directIds.size, taskIds: [...directIds].slice(0, 20),
      }) };
    }
    case 'set_assignments': {
      const taskId = text(args, 'taskId');
      const assignments = parseAssignments(args.assignments);
      if (!taskId || !assignments) return fail(session, 'taskId and assignments are required.');
      if (!findTask(working, taskId)) return fail(session, 'Task was not found.');
      return commitMutation(session, updateTask(working, taskId, { assignments }), 'Task was not found.');
    }
    case 'set_dependencies': {
      const taskId = text(args, 'taskId');
      const dependencies = parseDependencies(args.dependencies);
      if (!taskId || !dependencies) return fail(session, 'taskId and dependencies are required.');
      if (!findTask(working, taskId)) return fail(session, 'Task was not found.');
      return commitMutation(session, updateTask(working, taskId, { dependencies }), 'Task was not found.');
    }
    case 'add_task': {
      const projectId = text(args, 'projectId');
      const name = text(args, 'name');
      const start = text(args, 'start');
      const duration = numberOf(args, 'durationDays');
      const hours = numberOf(args, 'hours');
      const laborCategoryId = args.laborCategoryId === undefined ? working.laborCategories[0]?.id ?? '' : text(args, 'laborCategoryId') ?? '';
      if (!projectId || !findProject(working, projectId)) return fail(session, 'Project was not found.');
      if (!name || !start || !isIsoDate(start) || duration === null || duration < 1 || (args.hours !== undefined && (hours === null || hours < 0))) {
        return fail(session, 'Provide name, start, positive durationDays and optional nonnegative hours.');
      }
      const requested = text(args, 'cycle');
      const cycle = requested && isTaskCycle(requested) ? requested : undefined;
      const task: Task = {
        id: uid('task'),
        name,
        laborCategoryId,
        start,
        durationDays: Math.round(duration),
        hours: hours ?? autoHours(start, Math.round(duration), resolveCycle({ name, cycle })).hours,
        assignments: [],
        dependencies: [],
        ...(cycle ? { cycle } : {}),
        ...(text(args, 'notes') ? { notes: text(args, 'notes')! } : {}),
      };
      return commitMutation(session, addTask(working, projectId, task), 'Project was not found.');
    }
    case 'remove_task': {
      const taskId = text(args, 'taskId');
      if (!taskId) return fail(session, 'taskId is required.');
      return commitMutation(session, deleteTask(working, taskId), 'Task was not found.');
    }
    case 'add_deliverable': {
      const projectId = text(args, 'projectId');
      const name = text(args, 'name');
      const date = text(args, 'date');
      if (!projectId || !findProject(working, projectId)) return fail(session, 'Project was not found.');
      if (!name || !date || !isIsoDate(date)) return fail(session, 'name and date are required.');
      const linked = text(args, 'linkedTaskId');
      const deliverable: Deliverable = { id: uid('del'), name, date, ...(linked ? { linkedTaskId: linked } : {}) };
      return commitMutation(session, addDeliverable(working, projectId, deliverable), 'Project was not found.');
    }
    case 'set_deliverable': {
      const deliverableId = text(args, 'deliverableId');
      if (!deliverableId || !findDeliverable(working, deliverableId)) return fail(session, 'Deliverable was not found.');
      const patch: { name?: string; date?: string; linkedTaskId?: string } = {};
      const name = text(args, 'name');
      if (name) patch.name = name;
      if (args.date !== undefined) {
        const date = text(args, 'date');
        if (!date || !isIsoDate(date)) return fail(session, 'date must be YYYY-MM-DD.');
        patch.date = date;
      }
      if (args.linkedTaskId !== undefined) patch.linkedTaskId = typeof args.linkedTaskId === 'string' ? args.linkedTaskId : '';
      if (Object.keys(patch).length === 0) return fail(session, 'Provide a field to change.');
      return commitMutation(session, updateDeliverable(working, deliverableId, patch), 'Deliverable was not found.');
    }
    case 'remove_deliverable': {
      const deliverableId = text(args, 'deliverableId');
      if (!deliverableId || !findDeliverable(working, deliverableId)) return fail(session, 'Deliverable was not found.');
      return commitMutation(session, deleteDeliverable(working, deliverableId), 'Deliverable was not found.');
    }
    case 'add_project': {
      const taskOrderId = text(args, 'taskOrderId');
      const name = text(args, 'name');
      const popStart = text(args, 'popStart');
      const popEnd = text(args, 'popEnd');
      if (!taskOrderId || !name || !popStart || !popEnd || !isIsoDate(popStart) || !isIsoDate(popEnd)) {
        return fail(session, 'taskOrderId, name, popStart, and popEnd are required.');
      }
      return commitMutation(session, addProject(working, {
        taskOrderId,
        name,
        code: text(args, 'code') ?? suggestCode(name),
        summary: text(args, 'summary') ?? '',
        popStart,
        popEnd,
        ceilingHours: numberOf(args, 'ceilingHours') ?? 0,
        fundedHours: numberOf(args, 'fundedHours') ?? 0,
        start: text(args, 'start') ?? popStart,
        ...(text(args, 'templateId') ? { templateId: text(args, 'templateId')! } : {}),
      }), 'Task order was not found.');
    }
    case 'add_project_from_preset': {
      const taskOrderId = text(args, 'taskOrderId');
      const presetId = text(args, 'presetId');
      const name = text(args, 'name');
      const start = text(args, 'start');
      const preset = presetId ? working.presets?.find((item) => item.id === presetId) : undefined;
      if (!taskOrderId || !findTaskOrder(working, taskOrderId)) return fail(session, 'Task order was not found.');
      if (!preset || !name || !start || !isIsoDate(start)) return fail(session, 'presetId, name, and start are required.');
      const project = projectFromPreset(preset, { name, code: text(args, 'code') ?? suggestCode(name), start, summary: text(args, 'summary') ?? undefined });
      return commitMutation(session, insertProject(working, taskOrderId, project), 'Task order was not found.');
    }
    case 'set_project': {
      const projectId = text(args, 'projectId');
      if (!projectId || !findProject(working, projectId)) return fail(session, 'Project was not found.');
      const patch: Parameters<typeof updateProject>[2] = {};
      for (const key of ['name', 'code', 'summary', 'popStart', 'popEnd', 'taskOrderId'] as const) {
        const value = text(args, key);
        if (value) patch[key] = value;
      }
      if (args.popStart !== undefined && !isIsoDate(String(args.popStart))) return fail(session, 'popStart must be YYYY-MM-DD.');
      if (args.popEnd !== undefined && !isIsoDate(String(args.popEnd))) return fail(session, 'popEnd must be YYYY-MM-DD.');
      if (args.ceilingHours !== undefined) {
        const ceiling = numberOf(args, 'ceilingHours');
        if (ceiling === null || ceiling < 0) return fail(session, 'ceilingHours must be zero or more.');
        patch.ceilingHours = ceiling;
      }
      if (args.fundedHours !== undefined) {
        const funded = numberOf(args, 'fundedHours');
        if (funded === null || funded < 0) return fail(session, 'fundedHours must be zero or more.');
        patch.fundedHours = funded;
      }
      if (Object.keys(patch).length === 0) return fail(session, 'Provide a field to change.');
      return commitMutation(session, updateProject(working, projectId, patch), 'Project was not found.');
    }
    case 'remove_project': {
      const projectId = text(args, 'projectId');
      if (!projectId) return fail(session, 'projectId is required.');
      return commitMutation(session, deleteProject(working, projectId), 'Project was not found.');
    }
    case 'add_task_order': {
      const number = text(args, 'number');
      const title = text(args, 'title');
      const popStart = text(args, 'popStart');
      const popEnd = text(args, 'popEnd');
      if (!number || !title || !popStart || !popEnd || !isIsoDate(popStart) || !isIsoDate(popEnd)) {
        return fail(session, 'number, title, popStart, and popEnd are required.');
      }
      return commitMutation(session, addTaskOrder(working, {
        number,
        title,
        pws: text(args, 'pws') || title,
        popStart,
        popEnd,
        ceilingHours: numberOf(args, 'ceilingHours') ?? 0,
        fundedHours: numberOf(args, 'fundedHours') ?? 0,
      }), 'Could not add the task order.');
    }
    case 'set_task_order': {
      const taskOrderId = text(args, 'taskOrderId');
      if (!taskOrderId || !findTaskOrder(working, taskOrderId)) return fail(session, 'Task order was not found.');
      const taskOrder = findTaskOrder(working, taskOrderId)!;
      const patch: Parameters<typeof updateTaskOrder>[2] = {};
      for (const key of ['number', 'title', 'pws', 'popStart', 'popEnd'] as const) {
        const value = text(args, key);
        if (value) patch[key] = value;
      }
      if ((args.popStart !== undefined && !isIsoDate(String(args.popStart))) || (args.popEnd !== undefined && !isIsoDate(String(args.popEnd)))) {
        return fail(session, 'Dates must be YYYY-MM-DD.');
      }
      if (args.ceilingHours !== undefined) patch.ceilingHours = numberOf(args, 'ceilingHours') ?? -1;
      if (args.fundedHours !== undefined) patch.fundedHours = numberOf(args, 'fundedHours') ?? -1;
      if (args.funds !== undefined) {
        const record = asRecord(args.funds);
        if (!record) return fail(session, 'funds must be an object.');
        const legacy = ['fundedCost', 'fundedFee', 'invoiced', 'incurredNotBilled'];
        if (legacy.some((key) => record[key] !== undefined)) {
          const funds = parseFunds(args.funds);
          if (!funds) return fail(session, 'Legacy funds needs fundedCost, fundedFee, invoiced, incurredNotBilled, and an asOf date. Prefer ceiling, fee, expended, and asOf.');
          patch.funds = funds;
        } else {
          const edit: FundsEdit = {};
          for (const key of ['ceiling', 'fee', 'expended'] as const) {
            if (record[key] === undefined) continue;
            const value = record[key];
            if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fail(session, `${key} must be zero or more.`);
            edit[key] = value;
          }
          if (record.asOf !== undefined) {
            if (typeof record.asOf !== 'string' || !isIsoDate(record.asOf)) return fail(session, 'asOf must be YYYY-MM-DD.');
            edit.asOf = record.asOf;
          }
          if (Object.keys(edit).length === 0) return fail(session, 'funds needs at least one of ceiling, fee, expended, or asOf.');
          patch.funds = applyFundsEdit(taskOrder.funds, edit, previousSunday(todayIso()));
        }
      }
      if (Object.keys(patch).length === 0) return fail(session, 'Provide a field to change.');
      return commitMutation(session, updateTaskOrder(working, taskOrderId, patch), 'Task order was not found.');
    }
    case 'remove_task_order': {
      const taskOrderId = text(args, 'taskOrderId');
      if (!taskOrderId) return fail(session, 'taskOrderId is required.');
      return commitMutation(session, deleteTaskOrder(working, taskOrderId), 'Task order was not found.');
    }
    case 'add_person': {
      const name = text(args, 'name');
      const laborCategoryId = text(args, 'laborCategoryId');
      const weekly = numberOf(args, 'weeklyCapacityHours');
      if (!name || !laborCategoryId || weekly === null || weekly <= 0) return fail(session, 'name, laborCategoryId, and weeklyCapacityHours are required.');
      const person: Omit<Person, 'id'> = {
        name,
        laborCategoryId,
        weeklyCapacityHours: weekly,
        ...(numberOf(args, 'dailyCapacityHours') !== null ? { dailyCapacityHours: numberOf(args, 'dailyCapacityHours')! } : {}),
        ...(numberOf(args, 'hourlyRate') !== null ? { hourlyRate: numberOf(args, 'hourlyRate')! } : {}),
        ...(text(args, 'notes') ? { notes: text(args, 'notes')! } : {}),
      };
      return commitMutation(session, addPerson(working, person), 'Could not add that person.');
    }
    case 'set_person': {
      const personId = text(args, 'personId');
      if (!personId || !findPerson(working, personId)) return fail(session, 'Person was not found.');
      const patch: Parameters<typeof updatePerson>[2] = {};
      const name = text(args, 'name');
      if (name) patch.name = name;
      const category = text(args, 'laborCategoryId');
      if (category) patch.laborCategoryId = category;
      if (args.weeklyCapacityHours !== undefined) {
        const weekly = numberOf(args, 'weeklyCapacityHours');
        if (weekly === null || weekly <= 0) return fail(session, 'weeklyCapacityHours must be greater than zero.');
        patch.weeklyCapacityHours = weekly;
      }
      if (args.dailyCapacityHours === null) patch.dailyCapacityHours = undefined;
      else if (args.dailyCapacityHours !== undefined) patch.dailyCapacityHours = numberOf(args, 'dailyCapacityHours') ?? undefined;
      if (args.hourlyRate === null) patch.hourlyRate = undefined;
      else if (args.hourlyRate !== undefined) patch.hourlyRate = numberOf(args, 'hourlyRate') ?? undefined;
      if (args.notes !== undefined) patch.notes = typeof args.notes === 'string' ? args.notes : '';
      if (Object.keys(patch).length === 0) return fail(session, 'Provide a field to change.');
      return commitMutation(session, updatePerson(working, personId, patch), 'Person was not found.');
    }
    case 'remove_person': {
      const personId = text(args, 'personId');
      if (!personId) return fail(session, 'personId is required.');
      return commitMutation(session, deletePerson(working, personId), 'Person was not found.');
    }
    case 'add_labor_category': {
      const name = text(args, 'name');
      const color = text(args, 'color');
      if (!name || !color || !/^#[0-9a-fA-F]{6}$/.test(color)) return fail(session, 'name and a #RRGGBB color are required.');
      return commitMutation(session, addLaborCategory(working, name, color), 'Could not add that category.');
    }
    case 'set_labor_category': {
      const categoryId = text(args, 'categoryId');
      if (!categoryId) return fail(session, 'categoryId is required.');
      const patch: { name?: string; color?: string } = {};
      const name = text(args, 'name');
      if (name) patch.name = name;
      const color = text(args, 'color');
      if (color) {
        if (!/^#[0-9a-fA-F]{6}$/.test(color)) return fail(session, 'color must be #RRGGBB.');
        patch.color = color;
      }
      if (Object.keys(patch).length === 0) return fail(session, 'Provide a field to change.');
      return commitMutation(session, updateLaborCategory(working, categoryId, patch), 'Labor category was not found.');
    }
    case 'remove_labor_category': {
      const categoryId = text(args, 'categoryId');
      if (!categoryId || !working.laborCategories.some((category) => category.id === categoryId)) {
        return fail(session, 'Labor category was not found.');
      }
      const next: Program = { ...working, laborCategories: working.laborCategories.filter((category) => category.id !== categoryId) };
      return commitProgram(session, next, 'Removed a labor category.');
    }
    case 'add_rule': {
      const ruleText = text(args, 'text');
      if (!ruleText) return fail(session, 'text is required.');
      const scope = parseScope(args.scope);
      if (scope === null) return fail(session, 'scope.kind must be person, project, or taskOrder.');
      let check: PlanRuleLoadCheck | undefined;
      if (args.maxLoadPercent !== undefined) {
        const maxPercent = numberOf(args, 'maxLoadPercent');
        if (maxPercent === null || maxPercent <= 0) return fail(session, 'maxLoadPercent must be greater than zero.');
        check = { kind: 'personLoadPercent', maxPercent };
      }
      const rule: PlanRule = {
        id: uid('rule'),
        text: ruleText,
        enabled: args.enabled === undefined ? true : Boolean(args.enabled),
        ...(scope ? { scope } : {}),
        ...(check ? { check } : {}),
      };
      const next: Program = { ...working, rules: [...(working.rules ?? []), rule] };
      return commitProgram(session, next, 'Added a plan rule.');
    }
    case 'set_rule': {
      const ruleId = text(args, 'ruleId');
      const current = working.rules?.find((rule) => rule.id === ruleId);
      if (!ruleId || !current) return fail(session, 'Rule was not found.');
      const rules = (working.rules ?? []).map((rule) => {
        if (rule.id !== ruleId) return rule;
        return {
          ...rule,
          ...(text(args, 'text') ? { text: text(args, 'text')! } : {}),
          ...(args.enabled !== undefined ? { enabled: Boolean(args.enabled) } : {}),
        };
      });
      return commitProgram(session, { ...working, rules }, 'Updated a plan rule.');
    }
    case 'remove_rule': {
      const ruleId = text(args, 'ruleId');
      if (!ruleId || !working.rules?.some((rule) => rule.id === ruleId)) return fail(session, 'Rule was not found.');
      return commitProgram(session, { ...working, rules: (working.rules ?? []).filter((rule) => rule.id !== ruleId) }, 'Removed a plan rule.');
    }
    case 'set_plan_fields': {
      const patch: { name?: string; summary?: string } = {};
      const name = text(args, 'name');
      if (name) patch.name = name;
      if (args.summary !== undefined && typeof args.summary === 'string') patch.summary = args.summary;
      if (Object.keys(patch).length === 0) return fail(session, 'Provide a name or summary.');
      return commitMutation(session, updateProgramMeta(working, patch), 'Could not update the plan.');
    }
    case 'remove_template': {
      const templateId = text(args, 'templateId');
      if (!templateId) return fail(session, 'templateId is required.');
      return commitMutation(session, deleteTemplate(working, templateId), 'Template was not found.');
    }
    case 'remove_preset': {
      const presetId = text(args, 'presetId');
      if (!presetId || !working.presets?.some((preset) => preset.id === presetId)) return fail(session, 'Preset was not found.');
      return commitProgram(session, { ...working, presets: (working.presets ?? []).filter((preset) => preset.id !== presetId) }, 'Removed a preset.');
    }
    default:
      return fail(session, `Unknown tool ${name}.`);
  }
}
