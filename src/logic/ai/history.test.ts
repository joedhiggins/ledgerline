import { describe, expect, it, vi } from 'vitest';
import { sampleProgram } from '../../sample';
import { createPlanDraft, draftIsStale } from '../draft';
import { validatePlanFile } from '../validate';
import { readSnapshot, saveSnapshot, sessionFromFile, sinceLastTurn } from './context';
import { compactToolResults, modelHistory } from './history';
import type { ChatMessage } from './loop';

describe('assistant file identity', () => {
  it.each([1, 2])('opens version %i without planId and preserves its new ID across export', schemaVersion => {
    const legacy = { ...sampleProgram, schemaVersion };
    const file = validatePlanFile(legacy);
    expect(file.schemaVersion).toBe(2);
    expect(file.planId).toBeTruthy();
    expect(validatePlanFile(legacy).planId).not.toBe(file.planId);
    expect(validatePlanFile(JSON.parse(JSON.stringify(file)))).toEqual(file);
  });

  it('does not make an existing draft stale when assigning an ID', () => {
    const result = createPlanDraft(sampleProgram, 'Older draft');
    if (!result.ok) throw new Error(result.errors.join());
    const file = validatePlanFile({ ...sampleProgram, drafts: [result.draft] });
    expect(draftIsStale(file.drafts![0]!, file)).toBe(false);
  });

  it('isolates snapshots and reports edits between requests', () => {
    const map = new Map();
    vi.stubGlobal('localStorage', { getItem: map.get.bind(map), setItem: map.set.bind(map) });
    try {
      const file = validatePlanFile(sampleProgram);
      saveSnapshot(file.planId!, sessionFromFile(file));
      expect(readSnapshot('another')).toBeNull();
      file.taskOrders[0]!.projects[0]!.name = 'Updated between requests';
      expect(sinceLastTurn(readSnapshot(file.planId!), file)).toContain('Updated between requests');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('model history', () => {
  const user = { role: 'user', content: 'move' };
  const call = (id: string) => ({ id, type: 'function' as const, function: { name: 'move', arguments: '{}' } });
  const reply = (id: string) => ({ role: 'tool', tool_call_id: id, content: '{}' });
  const assistant = { role: 'assistant', tool_calls: [call('a'), call('b')] };
  const turn: ChatMessage[] = [user, assistant, reply('a'), reply('b'), { ...user, appReview: true }];
  it('keeps whole turns, including a long active turn and its review', () => {
    const log = Array.from({ length: 25 }, () => turn).flat();
    expect(modelHistory(log, 12)).toEqual([...turn, ...turn]);
    expect(modelHistory(log, 2)).toEqual(turn);
  });
  it('drops unmatched and partial exchanges after a stop', () => {
    expect(modelHistory([reply('a'), user, assistant, reply('b'), ...turn])).toEqual([user, ...turn]);
  });
});

it('trims only older tool replies without changing stored messages or call ids', () => {
  const content = 'x'.repeat(500);
  const messages = ['a', 'b', 'c'].flatMap(id => [
    { role: 'user', content },
    { role: 'assistant', content, tool_calls: [{ id, type: 'function' as const, function: { name: 'list_tasks', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: id, content },
  ]);
  const compact = compactToolResults(messages);
  expect(compact[2]).toEqual({ role: 'tool', tool_call_id: 'a', content: content.slice(0, 400) + ' [older tool result trimmed]' });
  expect(messages[2]!.content).toBe(content);
  expect(compact.slice(0, 2)).toEqual(messages.slice(0, 2));
  expect(compact.slice(3)).toEqual(messages.slice(3));
});
