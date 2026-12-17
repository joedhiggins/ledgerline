import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../../sample';
import { diffDays } from '../dates';
import { materializeDraft, stripPlanEnvelope } from '../draft';
import { findTask } from '../tree';
import { MAX_TOOL_TURNS, runToolLoop, type ChatMessage } from './loop';
import { mockAssistant } from './mock';
import { executeTool, TOOLS, type AiSession } from './tools';

describe('assistant tool loop', () => {
  it('stops after 20 turns when the model keeps calling tools', async () => {
    let calls = 0;
    const result = await runToolLoop({
      model: 'test',
      messages: [{ role: 'user', content: 'Keep going.' }],
      tools: TOOLS,
      complete: async () => {
        calls += 1;
        return {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: `c-${calls}`, type: 'function', function: { name: 'get_plan_summary', arguments: '{}' } }],
        };
      },
      execute: () => JSON.stringify({ ok: true }),
    });
    expect(calls).toBe(MAX_TOOL_TURNS);
    expect(result.turns).toBe(MAX_TOOL_TURNS);
    expect(result.stop).toBe('cap');
    expect(result.messages.filter((message) => message.role === 'tool')).toHaveLength(MAX_TOOL_TURNS);
  });

  it('stops when asked, before the cap', async () => {
    let calls = 0;
    const result = await runToolLoop({
      model: 'test',
      messages: [{ role: 'user', content: 'Go.' }],
      tools: [],
      shouldStop: () => calls >= 2,
      complete: async () => {
        calls += 1;
        return {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: `c-${calls}`, type: 'function', function: { name: 'get_plan_summary', arguments: '{}' } }],
        };
      },
      execute: () => JSON.stringify({ ok: true }),
    });
    expect(result.stop).toBe('stopped');
    expect(result.turns).toBeLessThan(MAX_TOOL_TURNS);
    expect(calls).toBe(2);
  });

  it('keeps provider fields on the assistant message across the next turn', async () => {
    const seen: ChatMessage[][] = [];
    let stream: boolean | null = null;
    const result = await runToolLoop({
      model: 'test',
      messages: [{ role: 'user', content: 'Mark it.' }],
      tools: TOOLS,
      complete: async (request) => {
        seen.push(request.messages);
        stream = request.stream;
        if (seen.length === 1) {
          return {
            role: 'assistant',
            content: null,
            signature: 'keep-me',
            tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'get_plan_summary', arguments: '{}' } }],
          };
        }
        return { role: 'assistant', content: 'Done.' };
      },
      execute: () => JSON.stringify({ ok: true }),
    });
    expect(result.stop).toBe('done');
    const echoed = seen[1]?.find((message) => message.role === 'assistant');
    expect(echoed?.signature).toBe('keep-me');
    expect(seen[1]?.some((message) => message.role === 'tool' && message.tool_call_id === 'call-1')).toBe(true);
    expect(stream).toBe(false);
  });

  it('uses the mock model to propose a draft and nothing else', async () => {
    const committed = stripPlanEnvelope(sampleProgram);
    const task = committed.taskOrders[0]!.projects[0]!.tasks[0]!;
    let current: AiSession = { committed, draft: null };
    const result = await runToolLoop({
      model: 'mock',
      messages: [{ role: 'user', content: 'Slide the first project by 3 days' }],
      tools: TOOLS,
      complete: async (request) => mockAssistant(request.messages),
      execute: (name, args) => {
        const outcome = executeTool(current, name, args);
        current = { committed, draft: outcome.draft };
        return outcome.content;
      },
    });
    expect(result.stop).toBe('done');
    expect(result.messages.some((message) => message.tool_calls?.some((call) => call.function.name === 'slide_project'))).toBe(true);
    expect(current.draft).not.toBeNull();
    const applied = materializeDraft(current.draft!);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const moved = findTask(applied.program, task.id);
    expect(diffDays(task.start, moved!.task.start)).toBe(3);
    expect(findTask(committed, task.id)!.task.start).toBe(task.start);
    expect(result.messages.at(-1)?.content).toContain('draft');
  });

  it('runs the scripted slide again on a later message', () => {
    const prior = mockAssistant([{ role: 'user', content: 'Slide the first project by 3 days' }]);
    const again = mockAssistant([
      { role: 'user', content: 'Slide the first project by 3 days' },
      prior,
      { role: 'tool', tool_call_id: 'old', content: '{"items":[{"id":"project-old"}]}' },
      { role: 'assistant', content: 'I proposed a 3-day slide in a draft.' },
      { role: 'user', content: 'Slide the first project by 5 days' },
    ]);
    expect(again.tool_calls?.[0]?.function.name).toBe('list_projects');
  });
});
