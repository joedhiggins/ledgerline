import { eachDate, isWeekend, maxIso, minIso, startOfWeek, taskEnd, weeksSpanning } from './dates';
import { roundHours } from './format';
import { allTasks } from './tree';
import type { Program, Task } from '../types';

export interface TaskSlice {
  taskId: string;
  taskName: string;
  projectName: string;
  taskOrderNumber: string;
  hours: number;
}

export interface WeekCell {
  weekStart: string;
  hours: number;
  tasks: TaskSlice[];
}

export function hoursByWeek(hours: number, start: string, durationDays: number): Map<string, number> {
  const map = new Map<string, number>();
  if (hours <= 0) return map;
  const finish = taskEnd(start, durationDays);
  const weekdays = eachDate(start, finish).filter((day) => !isWeekend(day));
  const days = weekdays.length > 0 ? weekdays : [start];
  const perDay = hours / days.length;
  for (const day of days) {
    const week = startOfWeek(day);
    map.set(week, (map.get(week) ?? 0) + perDay);
  }
  return map;
}

export function timelineWeeks(program: Program): string[] {
  const dates: string[] = [];
  for (const taskOrder of program.taskOrders) {
    dates.push(taskOrder.popStart, taskOrder.popEnd);
    for (const project of taskOrder.projects) {
      dates.push(project.popStart, project.popEnd);
      for (const task of project.tasks) {
        dates.push(task.start, taskEnd(task.start, task.durationDays));
      }
      for (const deliverable of project.deliverables) dates.push(deliverable.date);
    }
  }
  const start = minIso(dates);
  const end = maxIso(dates);
  if (!start || !end) return [];
  return weeksSpanning(start, end);
}

export function personWeekLoads(program: Program, weeks: string[]): Map<string, Map<string, WeekCell>> {
  const byPerson = new Map<string, Map<string, WeekCell>>();
  for (const person of program.people) byPerson.set(person.id, new Map());

  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        for (const assignment of task.assignments) {
          const personWeeks = byPerson.get(assignment.personId);
          if (!personWeeks || assignment.hours <= 0) continue;
          const spread = hoursByWeek(assignment.hours, task.start, task.durationDays);
          for (const [week, hours] of spread) {
            const cell = personWeeks.get(week) ?? { weekStart: week, hours: 0, tasks: [] };
            cell.hours += hours;
            cell.tasks.push({
              taskId: task.id,
              taskName: task.name,
              projectName: project.name,
              taskOrderNumber: taskOrder.number,
              hours,
            });
            personWeeks.set(week, cell);
          }
        }
      }
    }
  }

  for (const weeksMap of byPerson.values()) {
    for (const cell of weeksMap.values()) {
      cell.hours = roundHours(cell.hours);
      cell.tasks.sort((a, b) => b.hours - a.hours);
    }
  }

  // Keep the requested week keys addressable even when a person has no work there.
  void weeks;
  return byPerson;
}

export function loadPercent(hours: number, capacity: number): number {
  if (capacity <= 0) return hours > 0 ? Number.POSITIVE_INFINITY : 0;
  return (hours / capacity) * 100;
}

export function isOverAllocated(hours: number, capacity: number): boolean {
  return hours > capacity + 0.05;
}

export interface PersonPeak {
  personId: string;
  peakPercent: number;
  peakWeek: string | null;
}

export function personPeaks(program: Program): PersonPeak[] {
  const weeks = timelineWeeks(program);
  const loads = personWeekLoads(program, weeks);
  return program.people.map((person) => {
    let peakPercent = 0;
    let peakWeek: string | null = null;
    const cells = loads.get(person.id);
    if (cells) {
      for (const [week, cell] of cells) {
        const percent = loadPercent(cell.hours, person.weeklyCapacityHours);
        if (percent > peakPercent) {
          peakPercent = percent;
          peakWeek = week;
        }
      }
    }
    return { personId: person.id, peakPercent, peakWeek };
  });
}

export function overAllocatedPeople(program: Program): PersonPeak[] {
  return personPeaks(program).filter((peak) => peak.peakPercent > 100.5);
}

export function taskHourSpread(task: Task): Map<string, number> {
  return hoursByWeek(task.hours, task.start, task.durationDays);
}

export function cumulativeBurn(
  tasks: Task[],
  weekStarts: string[],
): { weekStart: string; hours: number; cumulative: number }[] {
  const totals = new Map<string, number>();
  for (const task of tasks) {
    for (const [week, hours] of taskHourSpread(task)) {
      totals.set(week, (totals.get(week) ?? 0) + hours);
    }
  }
  let cumulative = 0;
  return weekStarts.map((weekStart) => {
    const hours = roundHours(totals.get(weekStart) ?? 0);
    cumulative = roundHours(cumulative + hours);
    return { weekStart, hours, cumulative };
  });
}

export function programTaskCount(program: Program): number {
  return allTasks(program).length;
}
