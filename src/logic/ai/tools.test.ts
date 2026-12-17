import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../../sample';
import { diffDays } from '../dates';
import { materializeDraft, planFingerprint, stripPlanEnvelope, type PlanDraft } from '../draft';
import { allTasks, findTask } from '../tree';
import { validateProgram } from '../validate';
import { BULK_SLIDE_TASKS, draftConfirmReasons } from './confirm';
import { systemPrompt } from './prompt';
import { executeTool, sessionWorking, TOOLS, type AiSession } from './tools';

const committed = stripPlanEnvelope(sampleProgram);
const fingerprint = planFingerprint(committed);

function session(draft: PlanDraft | null = null): AiSession {
  return { committed, draft };
}

function call(name: string, args: unknown, draft: PlanDraft | null = null) {
  const outcome = executeTool(session(draft), name, args);
  expect(planFingerprint(committed)).toBe(fingerprint);
  expect(planFingerprint(sampleProgram)).toBe(fingerprint);
  return { outcome, body: JSON.parse(outcome.content) as Record<string, unknown> };
}

const project = committed.taskOrders[0]!.projects[0]!;
const task = project.tasks[0]!;
const linked = committed.taskOrders
  .flatMap((order) => order.projects.flatMap((item) => item.tasks))
  .find((item) => item.dependencies.length > 0)!;
const person = committed.people[0]!;
const category = committed.laborCategories[0]!;
const template = committed.templates[0]!;
const preset = committed.presets?.[0];
const rule = committed.rules[0]!;
const deliverable = project.deliverables[0]!;

describe('assistant tools', () => {
  it('names every tool once', () => {
    const names = TOOLS.map((tool) => tool.function.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThan(30);
  });

  it('answers every tool without throwing, and empty arguments do not write', () => {
    for (const tool of TOOLS) {
      const { outcome, body } = call(tool.function.name, {});
      expect(typeof body.ok, tool.function.name).toBe('boolean');
      if (body.ok !== true) expect(typeof body.error).toBe('string');
      expect(outcome.changed, tool.function.name).toBe(false);
      expect(outcome.draft).toBeNull();
    }
  });

  it('reads paged sections of the fictional plan', () => {
    expect(call('get_plan_summary', {}).body.ok).toBe(true);
    expect(call('list_task_orders', { page: 1, pageSize: 1 }).body.total).toBe(committed.taskOrders.length);
    expect(call('get_task_order', { taskOrderId: committed.taskOrders[0]!.id }).body.number).toBe(committed.taskOrders[0]!.number);
    const projects = call('list_projects', { page: 1, pageSize: 2 }).body;
    expect(projects.items).toHaveLength(2);
    expect(call('get_project', { projectId: project.id }).body.name).toBe(project.name);
    const page1 = call('list_tasks', { page: 1, pageSize: 2 }).body;
    const page2 = call('list_tasks', { page: 2, pageSize: 2 }).body;
    const ids1 = (page1.items as { id: string }[]).map((item) => item.id);
    const ids2 = (page2.items as { id: string }[]).map((item) => item.id);
    expect(ids1.some((id) => ids2.includes(id))).toBe(false);
    expect(call('get_task', { taskId: task.id }).body.id).toBe(task.id);
    expect(call('list_deliverables', { projectId: project.id }).body.total).toBe(project.deliverables.length);
    expect(call('list_people', { page: 1, pageSize: 1 }).body.total).toBe(committed.people.length);
    expect(call('get_person', { personId: person.id }).body.name).toBe(person.name);
    expect(call('list_notes', {}).body.ok).toBe(true);
    expect(call('list_rules', {}).body.ok).toBe(true);
    expect(call('list_labor_categories', {}).body.ok).toBe(true);
    expect(call('list_templates', {}).body.ok).toBe(true);
    expect(call('list_presets', {}).body.ok).toBe(true);
    const load = call('get_load', { personId: person.id, page: 1, pageSize: 3 }).body;
    expect(load.ok).toBe(true);
    expect((load.items as unknown[]).length).toBeLessThanOrEqual(3);
    expect(call('validate_plan', {}).body.valid).toBe(true);
    expect(call('get_task', { taskId: 'missing' }).body.ok).toBe(false);
  });

  it('writes only into a draft and leaves the committed plan unchanged', () => {
    const writes: { name: string; args: Record<string, unknown> }[] = [
      { name: 'slide_tasks', args: { taskIds: [task.id], deltaDays: 2 } },
      { name: 'slide_project', args: { projectId: project.id, deltaDays: 3 } },
      { name: 'slide_deliverable', args: { deliverableId: deliverable.id, deltaDays: 1 } },
      { name: 'set_task_fields', args: { taskId: task.id, hours: task.hours + 1 } },
      { name: 'set_assignments', args: { taskId: task.id, assignments: [{ personId: person.id, hours: 4 }] } },
      { name: 'set_dependencies', args: { taskId: linked.id, dependencies: [] } },
      { name: 'add_task', args: { projectId: project.id, name: 'Fictional extra step', start: project.popStart, durationDays: 5, hours: 8, laborCategoryId: category.id } },
      { name: 'remove_task', args: { taskId: task.id } },
      { name: 'add_deliverable', args: { projectId: project.id, name: 'Fictional package', date: project.popEnd } },
      { name: 'set_deliverable', args: { deliverableId: deliverable.id, name: 'Fictional renamed package' } },
      { name: 'remove_deliverable', args: { deliverableId: deliverable.id } },
      { name: 'add_project', args: { taskOrderId: project.id ? committed.taskOrders[0]!.id : '', name: 'Fictional added project', popStart: committed.taskOrders[0]!.popStart, popEnd: committed.taskOrders[0]!.popEnd, templateId: template.id, start: committed.taskOrders[0]!.popStart } },
      { name: 'add_project_from_preset', args: { taskOrderId: committed.taskOrders[0]!.id, presetId: preset?.id, name: 'Fictional preset project', start: committed.taskOrders[0]!.popStart } },
      { name: 'set_project', args: { projectId: project.id, summary: 'Fictional summary from the assistant.' } },
      { name: 'remove_project', args: { projectId: project.id } },
      { name: 'add_task_order', args: { number: 'TO-0000', title: 'Fictional task order', popStart: '2026-01-01', popEnd: '2026-12-31' } },
      { name: 'set_task_order', args: { taskOrderId: committed.taskOrders[0]!.id, title: 'Fictional retitle' } },
      { name: 'remove_task_order', args: { taskOrderId: committed.taskOrders[0]!.id } },
      { name: 'add_person', args: { name: 'F. Example', laborCategoryId: category.id, weeklyCapacityHours: 40, notes: 'Fictional person note.' } },
      { name: 'set_person', args: { personId: person.id, notes: 'Fictional updated note.' } },
      { name: 'remove_person', args: { personId: person.id } },
      { name: 'add_labor_category', args: { name: 'Fictional category', color: '#336699' } },
      { name: 'set_labor_category', args: { categoryId: category.id, name: 'Fictional renamed category' } },
      { name: 'add_rule', args: { text: 'Keep the fictional sample inside its period of performance.', maxLoadPercent: 90 } },
      { name: 'set_rule', args: { ruleId: rule.id, enabled: false } },
      { name: 'remove_rule', args: { ruleId: rule.id } },
      { name: 'set_plan_fields', args: { summary: 'Fictional summary.' } },
      { name: 'remove_template', args: { templateId: template.id } },
      { name: 'remove_preset', args: { presetId: preset?.id } },
    ];
    for (const write of writes) {
      const { outcome, body } = call(write.name, write.args);
      expect(body.ok, `${write.name} ${JSON.stringify(body)}`).toBe(true);
      expect(outcome.changed, write.name).toBe(true);
      expect(outcome.draft).not.toBeNull();
      const applied = materializeDraft(outcome.draft!);
      expect(applied.ok, write.name).toBe(true);
      if (applied.ok) expect(() => validateProgram(applied.program)).not.toThrow();
      expect(planFingerprint(committed)).toBe(fingerprint);
    }
  });

  it('stacks a second edit on the same draft and reports impact', () => {
    const first = call('slide_project', { projectId: project.id, deltaDays: 3 });
    expect(first.body.needsConfirm).toBe(false);
    expect(first.body.review).toBe('small');
    const second = call('set_task_fields', { taskId: task.id, notes: 'Fictional assistant note.' }, first.outcome.draft);
    expect(second.body.ok).toBe(true);
    const applied = materializeDraft(second.outcome.draft!);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const moved = findTask(applied.program, task.id);
    expect(diffDays(task.start, moved!.task.start)).toBe(3);
    expect(moved!.task.notes).toBe('Fictional assistant note.');
    expect(sessionWorking({ committed, draft: null }).taskOrders[0]!.projects[0]!.tasks[0]!.start).toBe(task.start);
  });

  it('flags project removal, task-order removal, and a long slide for an extra confirm', () => {
    const projectGone = call('remove_project', { projectId: project.id });
    expect(projectGone.body.needsConfirm).toBe(true);
    expect(draftConfirmReasons(projectGone.outcome.draft!)).toContain('This draft removes a project.');
    const orderGone = call('remove_task_order', { taskOrderId: committed.taskOrders[0]!.id });
    expect(orderGone.body.needsConfirm).toBe(true);
    const far = call('slide_project', { projectId: project.id, deltaDays: 21 });
    expect(far.body.needsConfirm).toBe(true);
    expect(String(far.body.confirmReasons)).toContain('14 days');
  });

  it('returns the validator error and does not keep a bad edit', () => {
    const bad = call('set_task_fields', { taskId: task.id, start: 'March 3' });
    expect(bad.body.ok).toBe(false);
    expect(bad.outcome.draft).toBeNull();
    const used = call('remove_labor_category', { categoryId: category.id });
    expect(used.body.ok).toBe(false);
    expect(String(used.body.error).length).toBeGreaterThan(0);
  });

  it('removes a labor category only after nothing uses it', () => {
    const added = call('add_labor_category', { name: 'Fictional spare', color: '#112233' });
    const applied = materializeDraft(added.outcome.draft!);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const created = applied.program.laborCategories.find((item) => item.name === 'Fictional spare');
    const removed = call('remove_labor_category', { categoryId: created!.id }, added.outcome.draft);
    expect(removed.body.ok).toBe(true);
    const next = materializeDraft(removed.outcome.draft!);
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.program.laborCategories.some((item) => item.id === created!.id)).toBe(false);
  });

  it('puts plan rules and person notes in the system prompt', () => {
    const prompt = systemPrompt(committed);
    expect(prompt).toContain(committed.rules.find((item) => item.enabled)?.text ?? '');
    const noted = committed.people.find((item) => item.notes);
    expect(prompt).toContain(noted?.name ?? '');
    expect(prompt).toContain('never apply');
  });

  it('rejects an unknown tool', () => {
    expect(call('export_json', {}).body.ok).toBe(false);
  });
});

describe('assignment tools', () => {
  const a = person.id;
  const b = committed.people[1]!.id;
  const move = { fromPersonId: a, toPersonId: b };
  const plan = structuredClone(committed);
  const tasks = allTasks(plan);
  for (const item of tasks) item.assignments = [{ personId: b, hours: 2 }];
  for (const item of tasks.slice(0, BULK_SLIDE_TASKS + 1)) item.assignments.push({ personId: a, hours: 4 });
  const initial = { committed: plan, draft: null };

  it('filters assignments and summarizes only matching load', () => {
    const scope = { projectId: project.id, taskOrderId: plan.taskOrders[0]!.id, personId: a };
    const page = JSON.parse(executeTool(initial, 'list_tasks', { ...scope, includeAssignments: true, pageSize: 110 }).content);
    expect(page.pageSize).toBe(100);
    expect(page.total).toBe(Math.min(project.tasks.length, BULK_SLIDE_TASKS + 1));
    expect(page.items[0].assignments).toEqual(tasks[0]!.assignments);
    const summary = JSON.parse(executeTool(initial, 'get_load', scope).content).items[0];
    const weekly = JSON.parse(executeTool(initial, 'get_load', { ...scope, compact: false }).content).items;
    expect(summary.personId).toBe(a);
    expect(summary.peakPercent).toBeGreaterThanOrEqual(weekly[0].percent);
    expect(summary.week).toBeUndefined();
    const outside = { ...scope, taskOrderId: 'other-order' };
    expect(JSON.parse(executeTool(initial, 'get_load', outside).content).items[0].peakPercent).toBe(0);
    expect(JSON.parse(executeTool(initial, 'list_tasks', outside).content).total).toBe(0);
  });

  it('swaps simultaneously in one draft and flags bulk assignment changes', () => {
    const result = executeTool(initial, 'reassign_people', { changes: [move, { fromPersonId: b, toPersonId: a }] });
    expect(JSON.parse(result.content).tasksChanged).toBe(tasks.length);
    expect(draftConfirmReasons(result.draft!)).toContainEqual(expect.stringMatching(/assignments/i));
    const next = sessionWorking({ ...initial, draft: result.draft });
    expect(allTasks(next)[0]!.assignments).toEqual([{ personId: a, hours: 2 }, { personId: b, hours: 4 }]);
    expect(tasks[0]!.assignments[0]!.personId).toBe(b);
  });

  it('merges a scoped move and rejects unknown people', () => {
    const result = executeTool(initial, 'reassign_people', { changes: [move], taskIds: [task.id] });
    expect(JSON.parse(result.content).tasksChanged).toBe(1);
    const next = sessionWorking({ ...initial, draft: result.draft });
    expect(allTasks(next)[0]!.assignments).toEqual([{ personId: b, hours: 6 }]);
    expect(executeTool(initial, 'reassign_people', { changes: [{ ...move, toPersonId: 'missing' }] }).draft).toBeNull();
  });

  it.each([['execution', 10], ['planning', 0]])('recalculates %s hours on observed Independence Day', (cycle, hours) => {
    const unassigned = structuredClone(committed);
    findTask(unassigned, task.id)!.task.assignments = [];
    const outcome = executeTool({ committed: unassigned, draft: null }, 'set_task_fields', {
      taskId: task.id, start: '2026-07-03', durationDays: 1, cycle, recalcHours: true,
    });
    expect(outcome.changed).toBe(true);
    expect(findTask(sessionWorking(session(outcome.draft)), task.id)!.task.hours).toBe(hours);
  });
});
