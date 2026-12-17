import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { buildIssues, severities } from './issues';
import { comparePlans } from './compare';
import { stripPlanEnvelope } from './draft';

describe('planning issues', () => {
  it('returns an empty list without work', () => {
    expect(buildIssues({ ...sampleProgram, taskOrders: [], rules: [] })).toEqual([]);
  });

  it('groups breaches and combines equivalent limits and duplicate preferences', () => {
    const plan = structuredClone(sampleProgram);
    const order = plan.taskOrders[0]!;
    order.ceilingHours = order.fundedHours = 0;
    for (const person of plan.people) person.weeklyCapacityHours = 1;
    plan.rules = [100, 80, 80].map((maxPercent, i) => ({
      id: String(i), text: 'Limit weekly load', enabled: true, check: { kind: 'personLoadPercent', maxPercent },
    }));
    const issues = buildIssues(plan);
    expect([...new Set(issues.map(issue => issue.severity))]).toEqual(severities);
    expect(issues.filter(issue => issue.view === 'hours' && issue.selection.id === order.id)).toHaveLength(1);
    plan.rules = plan.rules.slice(1, 2);
    expect(buildIssues(plan)).toEqual(issues);
    plan.rules[0]!.enabled = false;
    expect(buildIssues(plan).some(issue => issue.severity === severities[2])).toBe(false);
  });

  it('reveals broken dependencies by task and date without mutating comparison inputs', () => {
    const committed = stripPlanEnvelope(sampleProgram);
    const other = structuredClone(committed);
    const [first, next] = other.taskOrders.flatMap(o => o.projects.flatMap(p => p.tasks));
    next!.start = first!.start;
    next!.dependencies = [{ predecessorId: first!.id, type: 'FS', lagDays: 0 }];
    const snapshot = structuredClone([committed, other]);
    comparePlans(committed, other);
    expect(buildIssues(other)).toContainEqual(expect.objectContaining({
      view: 'gantt', selection: { kind: 'task', id: next!.id }, date: next!.start,
      text: expect.stringContaining('earliest'),
    }));
    expect([committed, other]).toEqual(snapshot);
  });
});
