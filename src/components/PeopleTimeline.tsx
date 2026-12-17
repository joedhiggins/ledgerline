import { useLayout } from './LayoutContext';
import { Splitter } from './Splitter';
import { dayShading } from './dayShading';
import { useEffect, useMemo, useState } from 'react';
import { collapsePeople, loadCollapsed, saveCollapsed, toggleCollapsed } from '../logic/collapse';
import { cycleColor, resolveCycle } from '../logic/cycle';
import { addDays, diffDays, eachDate, formatDayMonth, formatShort, isWeekend, maxIso, minIso, taskEnd } from '../logic/dates';
import { formatHours } from '../logic/format';
import { assignLanes, laneTop, lanesHeight, LANE_PITCH } from '../logic/lanes';
import { dailyCapacityHours } from '../logic/people';
import { PersonNotesMark } from './PersonNotes';
import { useStore } from '../store';
import type { Deliverable, Person, Program, Task } from '../types';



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
  const { layout: { peopleLabelWidth } } = useLayout();
  const { program, setSelection, selection, openDialog } = useStore();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsed);
  useEffect(() => {
    saveCollapsed(collapsed);
  }, [collapsed]);
  const model = useMemo(() => {
    if (!program) return null;
    const dates: string[] = [];
    const rows = program.people.map((person) => {
      const tasks: { task: Task; projectName: string; hours: number; deliverables: Deliverable[] }[] = [];
      for (const taskOrder of program.taskOrders) {
        for (const project of taskOrder.projects) {
          for (const task of project.tasks) {
            const assignment = task.assignments.find((item) => item.personId === person.id);
            if (!assignment) continue;
            tasks.push({
              task,
              projectName: project.name,
              hours: assignment.hours,
              deliverables: project.deliverables.filter((item) => item.linkedTaskId === task.id),
            });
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

  const px = 16;
  const shading = useMemo(() => model && dayShading(model.start, model.end, px), [model]);

  if (!program || !model) return null;
  const dayCount = diffDays(model.start, model.end) + 1;
  const width = dayCount * px;

  const personIds = program.people.map((person) => person.id);
  return (
    <div className="people-timeline" style={{ "--label": `${peopleLabelWidth}px` } as React.CSSProperties} data-testid="people-timeline">
      <div className="toolbar">
        <div className="zoom" role="group" aria-label="People collapse">
          <button type="button" onClick={() => setCollapsed((current) => collapsePeople(current, personIds, true))}>Task orders</button>
          <button type="button" onClick={() => setCollapsed((current) => collapsePeople(current, personIds, false))}>Projects</button>
          <button type="button" onClick={() => setCollapsed((current) => collapsePeople(current, personIds, false))}>Expand all</button>
        </div>
        <span className="muted">Task orders packs each person's tasks into lanes. Projects and Expand all open every person.</span>
      </div>
      <div className="people-scroll">
        <div style={{ ...shading?.style, width: peopleLabelWidth + width }}>
          <div className="gantt-head">
            <div className="gantt-label">Person<Splitter field="peopleLabelWidth" /></div>
            <div className="gantt-time" style={{ width }}>
              {Array.from({ length: dayCount }, (_, index) => {
                const date = addDays(model.start, index);
                if (isWeekend(date) && index % 7 !== 0) return null;
                return (
                  <div key={date} className="week-band" style={{ left: index * px, top: 8 }}>{index % 7 === 0 ? formatDayMonth(date) : ''}</div>
                );
              })}
              {shading?.titles}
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
              collapsed={Boolean(collapsed[row.person.id])}
              onToggle={() => setCollapsed((current) => toggleCollapsed(current, row.person.id))}
              selected={selection?.kind === "person" && selection.id === row.person.id}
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
  collapsed,
  onToggle,
  selected,
  selectedTaskId,
  onTask,
  onPerson,
  onRemove,
}: {
  person: Person;
  tasks: { task: Task; projectName: string; hours: number; deliverables: Deliverable[] }[];
  days: Map<string, number>;
  origin: string;
  px: number;
  width: number;
  collapsed: boolean;
  onToggle: () => void;
  selected: boolean;
  selectedTaskId: string;
  onTask: (id: string) => void;
  onPerson: () => void;
  onRemove: () => void;
}) {
  const capacity = dailyCapacityHours(person);
  const flags = [...days.entries()].filter(([, hours]) => hours > capacity + 0.05);
  const ordered = [...tasks].sort((a, b) => a.task.start.localeCompare(b.task.start) || a.task.name.localeCompare(b.task.name));
  const seen: Record<string, number> = {};
  const painted = ordered.map((item) => {
    const cycle = resolveCycle(item.task);
    const occurrence = seen[cycle] ?? 0;
    seen[cycle] = occurrence + 1;
    return { ...item, cycle, color: cycleColor(cycle, occurrence) };
  });
  const lanes = collapsed
    ? assignLanes(painted.map((item) => ({ id: item.task.id, start: item.task.start, end: taskEnd(item.task.start, item.task.durationDays) })))
    : null;
  const height = collapsed ? lanesHeight(lanes?.get(painted[0]?.task.id ?? '')?.laneCount ?? 1) : undefined;
  return (
    <div className={`gantt-row ${selected ? 'selected' : ''} ${collapsed ? 'collapsed' : ''}`} style={height ? { height } : undefined}>
      <div className="gantt-label">
        <button type="button" className="chevron" aria-expanded={!collapsed} aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${person.name}`} onClick={onToggle}>
          {collapsed ? '▸' : '▾'}
        </button>
        <button
          type="button"
          className="label-text"
          title={person.notes}
          aria-label={person.notes ? `${person.name}. Notes: ${person.notes}` : person.name}
          onClick={onPerson}
        >
          <strong><PersonNotesMark personId={person.id} notes={person.notes} compact />{person.name}</strong>
          <span>{formatHours(capacity)}h / weekday</span>
        </button>
        <button type="button" onClick={onRemove}>Remove</button>
      </div>
      <div className="gantt-time" style={{ width }}>
        {flags.map(([date]) => (
          <i key={date} className="day-flag" style={{ left: diffDays(origin, date) * px }} title={`${person.name} is over ${formatHours(capacity)}h on ${date}`} />
        ))}
        {painted.map((item) => {
          const located = item.task;
          const left = diffDays(origin, located.start) * px;
          const barWidth = Math.max(px, located.durationDays * px);
          const lane = lanes?.get(located.id)?.lane ?? 0;
          return (
            <button
              key={located.id}
              type="button"
              className={`bar lane-bar ${selectedTaskId === located.id ? 'moved' : ''}`}
              data-testid={`person-task-${located.id}`}
              style={{ left, width: barWidth, top: collapsed ? laneTop(lane) : 8, height: collapsed ? LANE_PITCH - 4 : undefined, background: item.color }}
              aria-label={located.name}
              title={`${located.name} · ${item.projectName} · ${item.cycle} · ${formatHours(item.hours)}h`}
              onClick={() => onTask(located.id)}
            >
              {barWidth > 72 ? located.name : ''}
            </button>
          );
        })}
        {collapsed && painted.flatMap((item) => {
          const lane = lanes?.get(item.task.id)?.lane ?? 0;
          return item.deliverables.map((deliverable) => (
            <button
              key={deliverable.id}
              type="button"
              className="diamond lane-diamond"
              style={{ left: diffDays(origin, deliverable.date) * px + px / 2, top: laneTop(lane) + 2 }}
              aria-label={deliverable.name}
              title={`${deliverable.name} · ${formatShort(deliverable.date)}`}
              onClick={() => onTask(item.task.id)}
            />
          ));
        })}
      </div>
    </div>
  );
}
