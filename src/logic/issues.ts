import type { Program } from '../types';
import type { Selection, ViewId } from '../store';
import { analyzeImpact } from './impact';
import { baselineFigures, formatMoney } from './funds';
import { formatHours, formatPercent } from './format';
import { loadRuleFindings } from './plan-rules';
import { findCycles, requiredStart } from './schedule';
import { plannedHours } from './tree';

export const severities = ['Contractual limits', 'Capacity warnings', 'Planning preferences'] as const;
export interface Issue {
  key: string;
  severity: typeof severities[number];
  selection: Selection;
  view: ViewId;
  date: string;
  text: string;
}

export function buildIssues(program: Program): Issue[] {
  const [contract, capacity, preference] = severities;
  const issues = new Map<string, Issue>();
  function add(key: string, severity: Issue['severity'], view: ViewId, selection: Selection, date: string, text: string) {
    if (!issues.has(key)) issues.set(key, { key, severity, view, selection, date, text });
  }
  // An empty schedule makes every existing breach visible to the impact checks.
  const report = analyzeImpact({ ...program, taskOrders: [] }, program, '', new Set(), new Map(), true, []);
  for (const w of report.warnings) {
    if (w.kind === 'outside-pop') {
      add(`pop:${w.id}:${w.popStart}:${w.popEnd}`, contract, 'gantt', { kind: w.entity, id: w.id }, w.date,
        `${w.name} · ${w.date} outside ${w.scopeName} PoP ${w.popStart} – ${w.popEnd}`);
    } else if (w.kind === 'over-allocation') {
      add(`load:${w.personId}:${w.weekStart}:100`, capacity, 'people', { kind: 'person', id: w.personId }, w.weekStart,
        `${w.personName} · week of ${w.weekStart} · ${formatHours(w.afterHours)}h / ${w.capacity}h`);
    }
  }
  for (const order of program.taskOrders) {
    const funds = baselineFigures(program, order);
    if (order.funds && funds.projected < -0.5) {
      add('funds:' + order.id, contract, 'funds', { kind: 'task-order', id: order.id }, funds.asOf ?? order.popStart,
        `${order.number} · ${funds.asOf ?? order.popStart} – ${order.popEnd} · projected spend ${formatMoney(funds.expended + funds.forecastAfter)} / ${formatMoney(funds.spendable)}`);
    }
    for (const item of [order, ...order.projects]) {
      const isOrder = 'projects' in item;
      const hours = plannedHours(isOrder ? item.projects.flatMap(p => p.tasks) : item.tasks);
      for (const [label, limit] of [['ceiling', item.ceilingHours], ['funded', item.fundedHours]] as const) {
        if (hours > limit + 0.05) {
          add(`hours:${item.id}:${limit}`, contract, 'hours', { kind: isOrder ? 'task-order' : 'project', id: item.id }, item.popStart,
            `${isOrder ? item.number : item.name} · ${item.popStart} – ${item.popEnd} · ${formatHours(hours)}h / ${limit}h ${label}`);
        }
      }
    }
  }
  const tasks = program.taskOrders.flatMap(o => o.projects.flatMap(p => p.tasks));
  const byId = new Map(tasks.map(t => [t.id, t]));
  for (const cycle of findCycles(tasks)) {
    const task = byId.get(cycle[0]!)!;
    add('cycle:' + cycle.join(','), contract, 'gantt', { kind: 'task', id: task.id }, task.start,
      `Dependency cycle · ${task.start} · ${cycle.map(id => byId.get(id)?.name).join(' → ')}`);
  }
  for (const task of tasks) {
    for (const dep of task.dependencies) {
      const pred = byId.get(dep.predecessorId);
      const earliest = pred && requiredStart(pred, dep, task.durationDays);
      if (!earliest || task.start < earliest) {
        add(`dep:${task.id}:${dep.predecessorId}:${dep.type}`, contract, 'gantt', { kind: 'task', id: task.id }, task.start,
          `${task.name} · ${task.start} · ${pred?.name ?? 'Missing predecessor'} ${dep.type} · earliest ${earliest ?? 'unknown'}`);
      }
    }
  }
  for (const rule of loadRuleFindings(program)) {
    if (rule.peakWeek) add(`load:${rule.personId}:${rule.peakWeek}:${rule.maxPercent}`, preference, 'people',
      { kind: 'person', id: rule.personId }, rule.peakWeek,
      `${rule.personName} · week of ${rule.peakWeek} · ${formatPercent(rule.peakPercent)} / ${rule.maxPercent}%`);
  }
  return [...issues.values()].sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity));
}
