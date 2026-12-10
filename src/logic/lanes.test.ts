import { describe, expect, it } from 'vitest';
import { collapseGantt, collapsePeople } from './collapse';
import { assignLanes, lanesHeight } from './lanes';

describe('lane packing', () => {
  it('keeps non-overlapping bars in one lane and stacks overlaps', () => {
    const placed = assignLanes([
      { id: 'a', start: '2026-10-01', end: '2026-10-10' },
      { id: 'b', start: '2026-10-11', end: '2026-10-20' },
      { id: 'c', start: '2026-10-05', end: '2026-10-12' },
      { id: 'd', start: '2026-10-21', end: '2026-10-25' },
    ]);
    expect(placed.get('a')).toEqual({ lane: 0, laneCount: 2 });
    expect(placed.get('b')?.lane).toBe(0);
    expect(placed.get('c')).toEqual({ lane: 1, laneCount: 2 });
    expect(placed.get('d')?.lane).toBe(0);
    expect(lanesHeight(1)).toBe(34);
    expect(lanesHeight(2)).toBeGreaterThan(34);
  });

  it('treats a shared day as an overlap', () => {
    const placed = assignLanes([
      { id: 'a', start: '2026-11-01', end: '2026-11-05' },
      { id: 'b', start: '2026-11-05', end: '2026-11-08' },
    ]);
    expect(placed.get('a')?.lane).toBe(0);
    expect(placed.get('b')?.lane).toBe(1);
    expect(placed.get('b')?.laneCount).toBe(2);
  });
});

describe('collapse level buttons', () => {
  it('persists task-order, project, and people summaries in the same map', () => {
    const taskOrders = ['to-1'];
    const projects = ['project-1', 'project-2'];
    const people = ['person-1'];
    let state = collapseGantt({}, taskOrders, projects, 'task-orders');
    expect(state['to-1']).toBe(true);
    expect(state['project-1']).toBeUndefined();
    state = collapseGantt(state, taskOrders, projects, 'projects');
    expect(state['to-1']).toBeUndefined();
    expect(state['project-1']).toBe(true);
    expect(state['project-2']).toBe(true);
    state = collapsePeople(state, people, true);
    expect(state['person-1']).toBe(true);
    state = collapseGantt(state, taskOrders, projects, 'expanded');
    expect(state['project-1']).toBeUndefined();
    expect(state['person-1']).toBe(true);
    state = collapsePeople(state, people, false);
    expect(state['person-1']).toBeUndefined();
  });
});