import { useMemo } from 'react';
import { addDays, diffDays, eachDate, formatDayMonth, isWeekend, maxIso, minIso, taskEnd } from '../logic/dates';
import { formatHours } from '../logic/format';
import { dailyCapacityHours } from '../logic/people';
import { useStore } from '../store';
import type { Person, Program, Task } from '../types';

const LABEL = 220;

function hoursOnDates(hours: number, start: string, durationDays: number): Map<string, number> {
  const days = eachDate(start, taskEnd(start, durationDays)).filter((date) => !isWeekend(date));
  const map = new Map<string, number>();
  if (days.length === 0 || hours <= 0) return map;
  const perDay = hours / days.length;
  for (const day of days) map.set(day, perDay);
  return map;
}

function personDayHours(program: Program, personId: string): Map<string, number> {
  const totals = new Map<string, number>();
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        const assignment = task.assignments.find((item) => item.personId === personId);
        if (!assignment) continue;
        for (const [date, hours] of hoursOnDates(assignment.hours, task.start, task.durationDays)) {
          totals.set(date, (totals.get(date) ?? 0) + hours);
        }
      }
    }
  }
  return totals;
}

export function PeopleTimeline() {
  const { program, setSelection, selection, openDialog } = useStore();
  const model = useMemo(() => {
    if (!program) return null;
    const dates: string[] = [];
    const rows = program.people.map((person) => {
      const tasks: { task: Task; projectName: string; hours: number }[] = [];
      for (const taskOrder of program.taskOrders) {
        for (const project of taskOrder.projects) {
          for (const task of project.tasks) {
            const assignment = task.assignments.find((item) => item.personId === person.id);
            if (!assignment) continue;
            tasks.push({ task, projectName: project.name, hours: assignment.hours });
            dates.push(task.start, taskEnd(task.start, task.durationDays));
          }
        }
      }
      return { person, tasks, days: personDayHours(program, person.id) };
    });
    const start = minIso(dates) ?? program.taskOrders[0]?.popStart ?? '2026-10-01';
    const end = maxIso(dates) ?? program.taskOrders[0]?.popEnd ?? '2026-12-31';
    return { start: addDays(start, -3), end: addDays(end, 7), rows };
  }, [program]);

  if (!program || !model) return null;
  const dayCount = diffDays(model.start, model.end) + 1;
  const px = 16;
  const width = dayCount * px;

  return (
    <div className="people-timeline" data-testid="people-timeline">
      <div className="people-scroll">
        <div style={{ width: LABEL + width }}>
          <div className="gantt-head">
            <div className="gantt-label">Person</div>
            <div className="gantt-time" style={{ width }}>
              {Array.from({ length: dayCount }, (_, index) => {
                const date = addDays(model.start, index);
                if (isWeekend(date) && index % 7 !== 0) return null;
                return (
                  <div key={date} className="week-band" style={{ left: index * px, top: 8 }}>{index % 7 === 0 ? formatDayMonth(date) : ''}</div>
                );
              })}
            </div>
          </div>
          {model.rows.map((row) => (
            <PersonRow
              key={row.person.id}
              person={row.person}
              tasks={row.tasks}
              days={row.days}
              origin={model.start}
              px={px}
              width={width}
              selectedTaskId={selection?.kind === 'task' ? selection.id : ''}
              onTask={(id) => setSelection({ kind: 'task', id })}
              onPerson={() => setSelection({ kind: 'person', id: row.person.id })}
              onRemove={() => {
                setSelection({ kind: 'person', id: row.person.id });
                openDialog({ type: 'confirm-delete' });
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function PersonRow({
  person,
  tasks,
  days,
  origin,
  px,
  width,
  selectedTaskId,
  onTask,
  onPerson,
  onRemove,
}: {
  person: Person;
  tasks: { task: Task; projectName: string; hours: number }[];
  days: Map<string, number>;
  origin: string;
  px: number;
  width: number;
  selectedTaskId: string;
  onTask: (id: string) => void;
  onPerson: () => void;
  onRemove: () => void;
}) {
  const capacity = dailyCapacityHours(person);
  const flags = [...days.entries()].filter(([, hours]) => hours > capacity + 0.05);
  return (
    <div className="gantt-row">
      <div className="gantt-label">
        <button type="button" className="label-text" onClick={onPerson}>
          <strong>{person.name}</strong>
          <span>{formatHours(capacity)}h / weekday</span>
        </button>
        <button type="button" onClick={onRemove}>Remove</button>
      </div>
      <div className="gantt-time" style={{ width }}>
        {flags.map(([date]) => (
          <i key={date} className="day-flag" style={{ left: diffDays(origin, date) * px }} title={`${person.name} is over ${formatHours(capacity)}h on ${date}`} />
        ))}
        {tasks.map((item) => {
          const located = item.task;
          const left = diffDays(origin, located.start) * px;
          const barWidth = Math.max(px, located.durationDays * px);
          return (
            <button
              key={located.id}
              type="button"
              className={`bar ${selectedTaskId === located.id ? 'moved' : ''}`}
              style={{ left, width: barWidth, background: '#1f6f6a' }}
              title={`${located.name} · ${item.projectName} · ${formatHours(item.hours)}h`}
              onClick={() => onTask(located.id)}
            >
              {barWidth > 72 ? located.name : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}
