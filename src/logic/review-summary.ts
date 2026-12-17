import type { Program } from '../types';
import { comparePlans } from './compare';
import { baselineFigures } from './funds';
import { buildIssues } from './issues';
import { allTasks, plannedHours } from './tree';

function staffing(plan: Program) {
  const tasks = new Map(plan.people.map(person => [person.id, new Set<string>()]));
  for (const task of allTasks(plan)) {
    for (const assignment of task.assignments) tasks.get(assignment.personId)?.add(task.id);
  }
  return tasks;
}

function funding(plan: Program) {
  return new Map(plan.taskOrders.filter(order => order.funds).map(order =>
    [order.id, { number: order.number, ...baselineFigures(plan, order) }]));
}

export function reviewSummary(before: Program, after: Program, name = 'Draft') {
  const comparison = comparePlans(before, after, name);
  const prior = staffing(before);
  const next = staffing(after);
  const added = after.people.filter(person => !prior.has(person.id));
  const removed = before.people.filter(person => !next.has(person.id));
  const reassigned = after.people.filter(person => {
    const old = prior.get(person.id);
    const current = next.get(person.id)!;
    return old && (old.size !== current.size || [...old].some(id => !current.has(id)));
  });

  const left = funding(before);
  const right = funding(after);
  const funds = [...new Set([...left.keys(), ...right.keys()])].flatMap(id => {
    const a = left.get(id);
    const b = right.get(id);
    const cost = (b?.forecastAfter ?? 0) - (a?.forecastAfter ?? 0);
    const balance = (b?.projected ?? 0) - (a?.projected ?? 0);
    return cost || balance || !a || !b ? [{ id, number: (b ?? a)!.number, cost, balance }] : [];
  });

  const oldIssues = new Map(buildIssues(before).map(issue => [issue.key, issue]));
  const newIssues = new Map(buildIssues(after).map(issue => [issue.key, issue]));
  return {
    comparison, added, removed, reassigned, funds,
    hours: plannedHours(allTasks(after)) - plannedHours(allTasks(before)),
    moved: comparison.scheduleShifts.tasks.length,
    deliverables: comparison.scheduleShifts.deliverables.length,
    popChanges: comparison.changes.filter(change => change.field === 'popStart' || change.field === 'popEnd').length,
    overruns: comparison.popOverruns.length,
    introduced: [...newIssues.values()].filter(issue => !oldIssues.has(issue.key)),
    resolved: [...oldIssues.values()].filter(issue => !newIssues.has(issue.key)),
  };
}
