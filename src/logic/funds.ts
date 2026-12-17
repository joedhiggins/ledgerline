import { addDays, eachDate, isWeekend, isIsoDate, parseIso, taskEnd } from './dates';
import { dailyCapacityHours, personRate } from './people';
import type { Program, Task, TaskOrder, TaskOrderFunds } from '../types';

export interface FundsInput {
  fundedCost: number;
  fundedFee: number;
  invoiced: number;
  incurredNotBilled: number;
  forecast: number;
}

export interface FundsFigures {
  fundedCost: number;
  fundedFee: number;
  total: number;
  invoiced: number;
  incurredNotBilled: number;
  balance: number;
  fundedInvoiced: number;
  fundedExecuted: number;
  forecast: number;
  fundedForecasted: number;
  projected: number;
}

export type PercentBand = 'ok' | 'warn' | 'bad' | 'none';

export function fundsFigures(input: FundsInput): FundsFigures {
  const total = input.fundedCost + input.fundedFee;
  const balance = total - input.invoiced - input.incurredNotBilled;
  const ratio = (numerator: number) => (total > 0 ? numerator / total : 0);
  return {
    fundedCost: input.fundedCost,
    fundedFee: input.fundedFee,
    total,
    invoiced: input.invoiced,
    incurredNotBilled: input.incurredNotBilled,
    balance,
    fundedInvoiced: ratio(input.invoiced),
    fundedExecuted: ratio(input.invoiced + input.incurredNotBilled),
    forecast: input.forecast,
    fundedForecasted: ratio(input.invoiced + input.incurredNotBilled + input.forecast),
    projected: input.fundedCost - (input.invoiced + input.incurredNotBilled) - input.forecast,
  };
}

/** Green below 85%, amber from 85% through 100%, red above 100%. */
export function percentBand(ratio: number): PercentBand {
  if (!Number.isFinite(ratio)) return 'none';
  const percent = ratio * 100;
  if (percent < 85) return 'ok';
  if (percent <= 100) return 'warn';
  return 'bad';
}

export function formatMoney(value: number): string {
  const abs = Math.abs(value).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  return value < -0.5 ? `(${abs})` : abs;
}

export function formatRatio(ratio: number): string {
  if (!Number.isFinite(ratio)) return '—';
  return `${Math.round(ratio * 100)}%`;
}

/** Sunday strictly before `reportDate`. A Sunday report uses the Sunday a week earlier. */
export function previousSunday(reportDate: string): string {
  const day = parseIso(reportDate).getDay();
  const back = day === 0 ? 7 : day;
  return addDays(reportDate, -back);
}

function weekdayShareAfter(task: Task, asOf: string, popEnd: string): number {
  const end = taskEnd(task.start, task.durationDays);
  const cappedEnd = end < popEnd ? end : popEnd;
  const weekdays = eachDate(task.start, end).filter((date) => !isWeekend(date));
  if (weekdays.length === 0 || cappedEnd <= asOf) return 0;
  const first = task.start > asOf ? task.start : addDays(asOf, 1);
  if (first > cappedEnd) return 0;
  const remaining = weekdays.filter((date) => date >= first && date <= cappedEnd).length;
  return remaining / weekdays.length;
}

/** Assigned planned hours after `asOf`, through task end, and not past the task order's PoP end, times each fully burdened rate. No fee is added. */
export function forecastCost(program: Program, taskOrder: TaskOrder): number {
  const asOf = taskOrder.funds?.asOf;
  if (!asOf) return 0;
  const people = new Map(program.people.map((person) => [person.id, person]));
  let cost = 0;
  for (const project of taskOrder.projects) {
    for (const task of project.tasks) {
      const share = weekdayShareAfter(task, asOf, taskOrder.popEnd);
      if (share <= 0) continue;
      for (const assignment of task.assignments) {
        const person = people.get(assignment.personId);
        if (!person) continue;
        cost += assignment.hours * share * personRate(person);
      }
    }
  }
  return Math.round(cost);
}

export function taskOrderFigures(program: Program, taskOrder: TaskOrder): FundsFigures {
  const funds = taskOrder.funds;
  return fundsFigures({
    fundedCost: funds?.fundedCost ?? 0,
    fundedFee: funds?.fundedFee ?? 0,
    invoiced: funds?.invoiced ?? 0,
    incurredNotBilled: funds?.incurredNotBilled ?? 0,
    forecast: forecastCost(program, taskOrder),
  });
}

export interface FundsDelta {
  taskOrderId: string;
  number: string;
  beforeProjected: number;
  afterProjected: number;
}

export function fundsDeltas(before: Program, after: Program): FundsDelta[] {
  const previous = new Map(before.taskOrders.map((taskOrder) => [taskOrder.id, taskOrder]));
  const deltas: FundsDelta[] = [];
  for (const taskOrder of after.taskOrders) {
    const prior = previous.get(taskOrder.id);
    if (!prior?.funds && !taskOrder.funds) continue;
    const beforeProjected = taskOrderFigures(before, prior ?? taskOrder).projected;
    const afterProjected = taskOrderFigures(after, taskOrder).projected;
    if (Math.abs(afterProjected - beforeProjected) < 1) continue;
    deltas.push({
      taskOrderId: taskOrder.id,
      number: taskOrder.number,
      beforeProjected,
      afterProjected,
    });
  }
  return deltas;
}

export function dailyOverload(hours: number, person: { dailyCapacityHours?: number; weeklyCapacityHours: number }): boolean {
  return hours > dailyCapacityHours(person) + 0.05;
}

export function baselineFigures(program: Program, taskOrder: TaskOrder) {
  const figures = taskOrderFigures(program, taskOrder);
  const spendable = figures.fundedCost;
  const expended = figures.invoiced + figures.incurredNotBilled;
  const forecastAfter = figures.forecast;
  return {
    ceiling: figures.total,
    fee: figures.fundedFee,
    spendable,
    expended,
    asOf: taskOrder.funds?.asOf,
    forecastAfter,
    remaining: spendable - expended,
    projected: figures.projected,
    pctExpended: spendable ? expended / spendable : 0,
    pctForecast: spendable ? (expended + forecastAfter) / spendable : 0,
  };
}

export type FundsEdit = { ceiling?: number; fee?: number; expended?: number; asOf?: string };

export function applyFundsEdit(funds: TaskOrderFunds | undefined, edit: FundsEdit, defaultAsOf: string): TaskOrderFunds {
  const next = funds ? { ...funds } : {
    fundedCost: 0, fundedFee: 0, invoiced: 0, incurredNotBilled: 0, asOf: defaultAsOf,
  };
  const ceiling = next.fundedCost + next.fundedFee;
  if (edit.fee !== undefined && Number.isFinite(edit.fee)) {
    next.fundedFee = edit.fee;
    next.fundedCost = ceiling - edit.fee;
  }
  if (edit.ceiling !== undefined && Number.isFinite(edit.ceiling)) {
    next.fundedCost = edit.ceiling - next.fundedFee;
  }
  if (edit.expended !== undefined && Number.isFinite(edit.expended)) {
    next.invoiced = edit.expended;
    next.incurredNotBilled = 0;
  }
  if (edit.asOf && isIsoDate(edit.asOf)) next.asOf = edit.asOf;
  return next;
}
