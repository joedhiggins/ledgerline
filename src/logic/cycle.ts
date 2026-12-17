import { observedHolidayName } from './holidays';
import { eachDate, isIsoDate, isWeekend, taskEnd } from './dates';
import type { TaskCycle } from '../types';

export type { TaskCycle };

/** Keyword lists Joseph asked for. The rightmost match wins, so "test readiness review" is planning. */
const CYCLE_KEYWORDS: { cycle: TaskCycle; pattern: RegExp }[] = [
  { cycle: 'planning', pattern: /\b(?:plans?|planning|eed|reviews?)\b/gi },
  { cycle: 'reporting', pattern: /\b(?:reports?|reporting|briefs?|briefing)\b/gi },
  { cycle: 'execution', pattern: /\b(?:tests?|testing|execution|events?)\b/gi },
];

export function inferCycle(name: string): TaskCycle {
  let best: { index: number; cycle: TaskCycle } | null = null;
  for (const { cycle, pattern } of CYCLE_KEYWORDS) {
    pattern.lastIndex = 0;
    let match = pattern.exec(name);
    while (match) {
      if (!best || match.index >= best.index) best = { index: match.index, cycle };
      match = pattern.exec(name);
    }
  }
  return best?.cycle ?? 'other';
}

export const TASK_CYCLES: TaskCycle[] = ['planning', 'reporting', 'execution', 'other'];

/** Primary shade, then the alternate used for the next segment of the same cycle. */
export const CYCLE_SHADES: Record<TaskCycle, readonly [string, string]> = {
  planning: ['#2f7d4a', '#1b5c34'],
  reporting: ['#8fceab', '#4e9a6e'],
  execution: ['#e6c15a', '#c4922a'],
  other: ['#c5ced6', '#8d97a0'],
};

export const DRAG_DEAD_ZONE_PX = 6;

export function isTaskCycle(value: string): value is TaskCycle {
  return (TASK_CYCLES as string[]).includes(value);
}

export function resolveCycle(task: { name: string; cycle?: TaskCycle }): TaskCycle {
  return task.cycle && isTaskCycle(task.cycle) ? task.cycle : inferCycle(task.name);
}

export function cycleColor(cycle: TaskCycle, occurrence: number): string {
  const [primary, alternate] = CYCLE_SHADES[cycle];
  return occurrence % 2 === 0 ? primary : alternate;
}

export function taskColor(task: Parameters<typeof resolveCycle>[0]): string {
  return cycleColor(resolveCycle(task), 0);
}

export const WORKDAY_RULE = 'Omit add_task hours for 8h per weekday and zero on weekends, or 10h per weekday and 8h per weekend day for execution. Observed federal holidays are workdays (10h) in execution and days off (0h) in every other cycle. Omitted cycle is inferred from the task name.';

export interface AutoHours {
  ok: boolean;
  hours: number;
  weekdays: number;
  weekendDays: number;
  holidays: number;
  hint: string;
}

/** 8h per non-holiday weekday, or 10h per weekday and 8h per weekend day when the cycle is execution. */
export function autoHours(start: string, durationDays: number, cycle: TaskCycle): AutoHours {
  if (!isIsoDate(start) || !Number.isFinite(durationDays) || durationDays < 1) {
    return { ok: false, hours: 0, weekdays: 0, weekendDays: 0, holidays: 0, hint: 'Set a start date and a duration of at least one day.' };
  }
  // The add dialog recalculates on each keystroke, including partial durations.
  const end = taskEnd(start, Math.round(durationDays));
  let weekdays = 0;
  let weekendDays = 0;
  const names: string[] = [];
  for (const date of eachDate(start, end)) {
    if (isWeekend(date)) weekendDays += 1;
    else {
      weekdays += 1;
      const name = observedHolidayName(date);
      if (name) names.push(name);
    }
  }
  const holidays = names.length;
  const action = cycle === 'execution' ? 'counted' : 'skipped';
  const note = holidays ? `${holidays} holiday${holidays === 1 ? '' : 's'} ${action}: ${names.join(', ')}.` : '';
  if (cycle === 'execution') {
    const hours = 10 * weekdays + 8 * weekendDays;
    return {
      ok: true,
      hours,
      weekdays,
      weekendDays,
      holidays,
      hint: `${weekdays} weekdays × 10h + ${weekendDays} weekend days × 8h = ${hours}h` + (note ? `. ${note}` : ''),
    };
  }
  const workdays = weekdays - holidays;
  const hours = 8 * workdays;
  const weekendLabel = weekendDays === 1 ? '1 weekend day is not counted' : `${weekendDays} weekend days are not counted`;
  return {
    ok: true,
    hours,
    weekdays,
    weekendDays,
    holidays,
    hint: `${workdays} weekdays × 8h = ${hours}h. ${weekendLabel}.` + (note ? ` ${note}` : ''),
  };
}

/** Content X of the pointer inside the timeline, including horizontal scroll. */
export function timelineContentX(clientX: number, containerLeft: number, scrollLeft: number): number {
  return clientX - containerLeft + scrollLeft;
}

/**
 * Day shift from a horizontal drag. Movement inside the dead zone is zero.
 * Past the dead zone, those pixels are not counted, so the first day does not jump.
 */
export function dragDayDelta(originX: number, currentX: number, pxPerDay: number, deadZonePx = DRAG_DEAD_ZONE_PX): number {
  if (!(pxPerDay > 0) || !Number.isFinite(originX) || !Number.isFinite(currentX)) return 0;
  const dx = currentX - originX;
  if (Math.abs(dx) <= deadZonePx) return 0;
  const past = dx > 0 ? dx - deadZonePx : dx + deadZonePx;
  return Math.round(past / pxPerDay);
}
