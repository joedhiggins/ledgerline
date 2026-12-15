import { describe, expect, it } from 'vitest';
import { collapseGantt, collapsePeople } from './collapse';
import { assignLanes, laneLabelBox, lanesHeight } from './lanes';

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

  it('keeps a collapsed label inside the bar and clear of a marker', () => {
    expect(laneLabelBox(120, [])).toEqual({ show: true, left: 4, width: 108 });
    expect(laneLabelBox(20, [])).toEqual({ show: false, left: 0, width: 0 });
    const stopped = laneLabelBox(160, [48]);
    expect(stopped.show).toBe(true);
    expect(stopped.left + stopped.width).toBeLessThan(48);
    const pushed = laneLabelBox(160, [6]);
    expect(pushed.show).toBe(true);
    expect(pushed.left).toBeGreaterThan(6);
    const shifted = laneLabelBox(400, [50, 220], 180, 400);
    expect(shifted.show).toBe(true);
    expect(shifted.left).toBeGreaterThanOrEqual(180);
    expect(shifted.left + shifted.width).toBeLessThanOrEqual(220);
    expect(laneLabelBox(400, [], 10, 30).show).toBe(false);
    const afterMarker = laneLabelBox(500, [20], 10, 500);
    expect(afterMarker.show).toBe(true);
    expect(afterMarker.left).toBeGreaterThan(20);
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