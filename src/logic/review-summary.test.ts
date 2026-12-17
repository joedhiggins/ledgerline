import { expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { reviewSummary } from './review-summary';

it('summarizes staffing, hours, funds, dates and stable issue differences', () => {
  const before = structuredClone(sampleProgram);
  const order = before.taskOrders[0];
  order.funds!.asOf = '2026-10-01';
  order.funds!.fundedCost = 1;
  const after = structuredClone(before);
  const changed = after.taskOrders[0];
  changed.funds!.fundedCost = 5000000;
  const project = changed.projects[0];
  const task = project.tasks[0];
  task.hours += 10;
  task.assignments[0].hours += 10;
  task.start = '2026-10-20';
  project.deliverables[0].date = '2029-01-01';
  project.popEnd = '2027-06-01';
  before.people.push({ ...before.people[0], id: 'former' });
  after.people.push({ ...after.people[0], id: 'new' });
  task.assignments[0].personId = 'new';
  const summary = reviewSummary(before, after);
  expect(summary.added.map(p => p.id)).toEqual(['new']);
  expect(summary.removed.map(p => p.id)).toEqual(['former']);
  expect(summary.reassigned.map(p => p.id)).toContain('person-patel');
  expect(summary.hours).toBe(10);
  expect(summary.funds[0].balance).toBeGreaterThan(0);
  expect(summary.funds[0].cost).not.toBe(0);
  expect(summary.moved).toBe(1);
  expect(summary.deliverables).toBe(1);
  expect(summary.popChanges).toBe(1);
  expect(summary.overruns).toBeGreaterThan(0);
  expect(summary.introduced.some(issue => issue.key.startsWith('pop:'))).toBe(true);
  expect(summary.resolved.some(issue => issue.key === 'funds:' + order.id)).toBe(true);
});

it('ignores issue wording changes', () => {
  const renamed = structuredClone(sampleProgram);
  renamed.people.forEach(person => person.name += ' Jr');
  expect(reviewSummary(sampleProgram, renamed)).toMatchObject({ introduced: [], resolved: [] });
});
