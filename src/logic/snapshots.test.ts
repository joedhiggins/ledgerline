import { expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { createSnapshot, estimateBytes, mergeSnapshots, newestFirst, parseSnapshots, pruneSnapshots, serializeHistory } from './snapshots';

const early = createSnapshot(sampleProgram, 'Early', '', '2026-01-01T00:00:00Z');
const late = createSnapshot(sampleProgram, 'Late', 'Review', '2026-02-01T00:00:00Z');

it('copies committed content and sorts and prunes without changing the input', () => {
  const items = [early, late];
  expect(early.plan.taskOrders).not.toBe(sampleProgram.taskOrders);
  expect(newestFirst(items)).toEqual([late, early]);
  expect(pruneSnapshots(items, 1)).toEqual([late]);
  expect(pruneSnapshots(items, new Date(late.timestamp))).toEqual([late]);
  expect(items[0]).toBe(early);
  expect(() => createSnapshot(sampleProgram, ' ')).toThrow();
});

it('round trips history and keeps local versions on id conflicts', () => {
  const raw = serializeHistory([early, late]);
  expect(estimateBytes(raw)).toBe(raw.length * 2);
  const parsed = parseSnapshots(JSON.parse(raw).snapshots);
  expect(parsed.map(item => item.id)).toEqual([late.id, early.id]);
  expect(mergeSnapshots([early], [{ ...early, name: 'Conflict' }])).toEqual([early]);
  expect(parseSnapshots([{ ...late, id: undefined }])[0].id).toBeTruthy();
  for (const change of [{ plan: {} }, { timestamp: 'today' }, { note: 2 }]) {
    expect(() => parseSnapshots([{ ...late, ...change }])).toThrow();
  }
});
