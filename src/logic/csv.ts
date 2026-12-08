import { loadPercent, personWeekLoads, timelineWeeks } from './load';
import { categoryName } from './tree';
import type { Program } from '../types';

function cell(value: string | number): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function peopleLoadCsv(program: Program): string {
  const weeks = timelineWeeks(program);
  const loads = personWeekLoads(program, weeks);
  const lines = [
    ['Person', 'Labor category', 'Week starting', 'Allocated hours', 'Capacity hours', 'Percent of capacity', 'Over allocated'].join(','),
  ];
  for (const person of program.people) {
    const cells = loads.get(person.id);
    if (!cells) continue;
    const rows = [...cells.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    for (const row of rows) {
      if (row.hours <= 0) continue;
      const percent = loadPercent(row.hours, person.weeklyCapacityHours);
      lines.push(
        [
          cell(person.name),
          cell(categoryName(program, person.laborCategoryId)),
          cell(row.weekStart),
          cell(row.hours),
          cell(person.weeklyCapacityHours),
          cell(Math.round(percent)),
          cell(percent > 100.5 ? 'yes' : 'no'),
        ].join(','),
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
