import { afterEach, expect, it, vi } from 'vitest';
import { sampleProgram } from '../../sample';
import { timelineChanges } from '../../components/DraftTimeline';
import { taskColor, WORKDAY_RULE } from '../cycle';
import { stripPlanEnvelope } from '../draft';
import { allTasks } from '../tree';
import { completeWithProxy } from './client';
import { reviewPrompt, sessionFromFile, sinceLastTurn } from './context';
import { MAX_TOOL_TURNS, runToolLoop } from './loop';
import { systemPrompt } from './prompt';
import { executeTool, sessionWorking } from './tools';

const committed = stripPlanEnvelope(sampleProgram);
const initial = { committed, draft: null };
const args = { projectId: committed.taskOrders[0].projects[0].id, start: '2026-05-01', durationDays: 3, name: 'Beacon testing' };
const session = { committed, draft: executeTool(initial, 'add_task', args).draft };
const working = sessionWorking(session);

it('uses the expanded cycle color and counts Friday and weekend execution hours', () => {
  const task = allTasks(working).find((item) => item.name === args.name)!;
  expect(task.hours).toBe(26);
  expect(task.laborCategoryId).toBe(committed.laborCategories[0].id);
  expect(taskColor(task)).toBe('#e6c15a');
  expect(taskColor({ ...task, cycle: 'reporting' })).toBe('#8fceab');
  for (const hours of [undefined, 0, 11]) {
    const draft = executeTool(initial, 'add_task', { ...args, cycle: 'planning', hours }).draft;
    expect(allTasks(sessionWorking({ committed, draft })).find((t) => t.name === args.name)?.hours).toBe(hours ?? 8);
  }
  expect(systemPrompt(committed)).toContain(WORKDAY_RULE);
  expect(systemPrompt(committed)).toContain('Observed federal holidays are workdays (10h) in execution and days off (0h)');
  expect(executeTool(initial, 'get_plan_summary', {}).content).toContain(WORKDAY_RULE);
});

it('retains original spans and distinguishes additions and removals', () => {
  const changed = structuredClone(working);
  const task = allTasks(changed)[0];
  task.durationDays += 2;
  const diff = timelineChanges(committed, changed);
  expect(diff.get(task.id)?.old).toMatchObject({ durationDays: task.durationDays - 2 });
  expect([...diff.values()].filter((pair) => !pair.old)).toHaveLength(1);
  expect([...timelineChanges(changed, committed).values()].filter((pair) => !pair.current)).toHaveLength(1);
});

it('separates draft decisions from manual edits', () => {
  expect(sinceLastTurn(initial, committed)).toBe('');
  expect(sinceLastTurn(session, { ...committed, drafts: [session.draft!] })).toContain('pending');
  expect(sinceLastTurn(session, committed)).toContain('discarded');
  const note = sinceLastTurn({ ...session, decision: 'accepted' }, { ...working, name: 'Beacon Valley' });
  expect(note).toContain('accepted');
  expect(note).toContain('Beacon Valley');
  expect(note).not.toContain(args.name);
  const edited = structuredClone(committed);
  allTasks(edited).forEach((t) => t.hours++);
  expect(sinceLastTurn(initial, edited)).toContain('+');
});

afterEach(() => vi.unstubAllGlobals());

const call = { id: 'a', function: { name: 'get_plan_summary', arguments: '{}' } };
const options = { model: 'test', tools: [], messages: [], complete: completeWithProxy, execute: () => '{}' };

it.each([null, [], call, [{}], [call]])('ends on stop with %j', async (tool_calls) => {
  const message = { content: [{ type: 'text', text: 'Ready' }], signature: 'saved', tool_calls };
  vi.stubGlobal('fetch', async () => Response.json({ choices: [{ finish_reason: 'stop', message }] }));
  const result = await runToolLoop(options);
  expect(result.turns).toBe(1);
  expect(result.messages).toEqual([{ role: 'assistant', content: 'Ready', signature: 'saved' }]);
});

it.each([
  { function_call: call.function },
  { tool_calls: call },
  { choices: [{ finish_reason: 'stop', message: { content: null, tool_calls: [call] } }] },
  { choices: [{ finish_reason: 'stop', message: { content: '', tool_calls: call } }] },
  { content: [{ type: 'tool_use', name: call.function.name, input: {} }] },
  { choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [call] } }] },
])('executes a real call then stops on plain text', async (payload) => {
  let n = 0;
  vi.stubGlobal('fetch', async () => Response.json(n++ ? { message: { content: 'Done' } } : payload));
  const result = await runToolLoop(options);
  expect(result.turns).toBe(2);
  expect(result.messages[1]?.role).toBe('tool');
});

it('counts review and fixes against the cap and resumes without repeating review', async () => {
  expect(MAX_TOOL_TURNS).toBe(20);
  const review = vi.fn(() => reviewPrompt(session));
  const complete = vi.fn().mockResolvedValueOnce({ content: 'Proposed' })
    .mockResolvedValueOnce({ tool_calls: [call] }).mockResolvedValue({ content: 'Checked' });
  const first = await runToolLoop({ ...options, complete, maxTurns: 1, review });
  expect(first.stop).toBe('cap');
  expect(first.messages[1].appReview).toBe(true);
  expect(first.messages[1].content).toContain('validate_plan: ok');
  expect(first.messages[1].content).toContain(args.name);
  const next = await runToolLoop({ ...options, complete, messages: first.messages });
  expect(next.turns).toBe(2);
  expect(next.stop).toBe('done');
  expect(review).toHaveBeenCalledTimes(1);
});

it('ignores malformed calls and skips review when stopped', async () => {
  const complete = async () => ({ role: 'assistant', content: 'Finished', tool_calls: call });
  vi.stubGlobal('fetch', async () => Response.json(await complete()));
  expect((await runToolLoop(options)).stop).toBe('done');
  const review = vi.fn(() => 'Review');
  const stopped = await runToolLoop({ ...options, review, shouldStop: () => true });
  expect(stopped.stop).toBe('stopped');
  expect(review).not.toHaveBeenCalled();
});

it('ignores a tool id echoed with final text even without a finish reason', async () => {
  let count = 0;
  vi.stubGlobal('fetch', async () => Response.json({
    content: count++ ? 'Finished' : null, tool_calls: [call],
  }));
  const execute = vi.fn(() => '{}');
  const result = await runToolLoop({ ...options, execute });
  expect(result.stop).toBe('done');
  expect(execute).toHaveBeenCalledTimes(1);
  expect(result.messages.at(-1)?.tool_calls).toBeUndefined();
});

it('resumes with the newly created draft and subsequent edits from the file', () => {
  expect(sessionFromFile(committed).draft).toBeNull();
  const file = { ...committed, activeDraftId: session.draft!.id, drafts: [session.draft!] };
  expect(sessionFromFile(file).draft).toEqual(session.draft);
  const edited = structuredClone(file);
  edited.drafts[0].edits = [];
  expect(sessionFromFile(edited).draft?.edits).toEqual([]);
  expect(sessionFromFile({ ...committed, name: 'Updated' }).committed.name).toBe('Updated');
});

it('ignores reordered deliverable fields and empty links while preserving real link changes', () => {
  const base = structuredClone(committed);
  const project = base.taskOrders[0].projects[0];
  const item = { id: 'fr1', name: 'FR-1 test plan', date: '2026-05-01' };
  project.deliverables.push(item);
  const draft = structuredClone(base);
  const changed = draft.taskOrders[0].projects[0];
  changed.tasks[0].start = '2027-01-01';
  changed.deliverables.pop();
  changed.deliverables.push({ date: item.date, id: item.id, name: item.name, linkedTaskId: '' });
  expect([...timelineChanges(base, draft).keys()]).toEqual([changed.tasks[0].id]);
  changed.deliverables.at(-1)!.linkedTaskId = changed.tasks[0].id;
  expect(timelineChanges(base, draft).has(item.id)).toBe(true);
});
