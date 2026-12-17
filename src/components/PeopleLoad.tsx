import { useAxisZoom } from './Zoom';
import { nextWeekWidth } from '../logic/zoom';
import { useLayout } from './LayoutContext';
import { useEffect, useMemo, useState } from 'react';
import { formatDayMonth, formatMonth, formatShort } from '../logic/dates';
import { formatHours, formatPercent } from '../logic/format';
import { isOverAllocated, loadPercent, personPeaks, personWeekLoads, timelineWeeks, type WeekCell } from '../logic/load';
import { categoryName } from '../logic/tree';
import { PersonNotesMark } from './PersonNotes';
import { useStore } from '../store';

export function PeopleLoad() {
  const { program, setSelection, selection } = useStore();
  const { scrollRef, width, controls } = useAxisZoom(52, 210, nextWeekWidth);
  const [picked, setPicked] = useState<{ personId: string; weekStart: string } | null>(null);
  const { target } = useLayout();
  useEffect(() => {
    if (target?.view === 'people') setPicked({ personId: target.selection.id, weekStart: target.date });
  }, [target]);
  const weeks = useMemo(() => (program ? timelineWeeks(program) : []), [program]);
  const loads = useMemo(() => (program ? personWeekLoads(program, weeks) : new Map()), [program, weeks]);
  const peaks = useMemo(() => (program ? personPeaks(program) : []), [program]);

  useEffect(() => {
    if (target) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const firstOver = scroller.querySelector<HTMLElement>('[data-over="true"]');
    if (!firstOver) return;
    const left = firstOver.offsetLeft - 230;
    scroller.scrollLeft = Math.max(0, left);
  }, [program?.id]);

  if (!program) return null;

  const people = [...program.people].sort((a, b) => {
    const peakA = peaks.find((peak) => peak.personId === a.id)?.peakPercent ?? 0;
    const peakB = peaks.find((peak) => peak.personId === b.id)?.peakPercent ?? 0;
    return peakB - peakA || a.name.localeCompare(b.name);
  });
  const groups: { label: string; span: number }[] = [];
  for (const week of weeks) {
    const label = formatMonth(week);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.span += 1;
    else groups.push({ label, span: 1 });
  }

  const pickedPerson = picked ? program.people.find((person) => person.id === picked.personId) : null;
  const pickedCell: WeekCell | undefined = picked ? loads.get(picked.personId)?.get(picked.weekStart) : undefined;

  return (
    <div className="people">
      <div className="toolbar">
        {controls}
        <span className="muted">Hours spread across weekdays. An exclamation mark means over 100% of that person's weekly capacity.</span>
        <span className="spacer" />
        <div className="legend">
          <span><i className="swatch" style={{ background: '#b7ddd7' }} /> Within capacity</span>
          <span><i className="swatch" style={{ background: '#f6e6c6' }} /> 90–100%</span>
          <span><i className="swatch" style={{ background: '#f6d6d1' }} /> Over 100%</span>
        </div>
      </div>
      <div className="people-scroll" ref={scrollRef} data-testid="people-load">
        <table className="people-table" style={{ tableLayout: "fixed", width: 210 + weeks.length * width }}>
          <colgroup><col style={{ width: 210 }} /><col span={weeks.length} style={{ width }} /></colgroup>
          <thead>
            <tr>
              <th className="person" rowSpan={2}>Person</th>
              {groups.map((group) => (
                <th key={group.label} colSpan={group.span}>{group.label}</th>
              ))}
            </tr>
            <tr className="weeks">
              {weeks.map((week) => (
                <th key={week}>{formatDayMonth(week).replace(' ', '\n')}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((person) => {
              const peak = peaks.find((item) => item.personId === person.id);
              const over = (peak?.peakPercent ?? 0) > 100.5;
              return (
                <tr key={person.id}>
                  <td className="person">
                    <button
                      type="button"
                      className="label-text"
                      style={{ background: 'transparent', border: 0, padding: 0, textAlign: 'left' }}
                      title={person.notes}
                      aria-label={person.notes ? `${person.name}. Notes: ${person.notes}` : person.name}
                      onClick={() => setSelection({ kind: 'person', id: person.id })}
                    >
                      <span className="person-name">{person.name} <PersonNotesMark personId={person.id} notes={person.notes} /></span>
                      <span className="sub">{categoryName(program, person.laborCategoryId)} · {formatHours(person.weeklyCapacityHours)}h/wk</span>
                      {over && peak?.peakWeek && (
                        <span className="peak-bad">Peak {formatPercent(peak.peakPercent)} · {formatDayMonth(peak.peakWeek)}</span>
                      )}
                    </button>
                  </td>
                  {weeks.map((week) => {
                    const cell = loads.get(person.id)?.get(week);
                    const hours = cell?.hours ?? 0;
                    const percent = hours > 0 ? loadPercent(hours, person.weeklyCapacityHours) : 0;
                    const level = percent > 100.5 ? 'over' : percent >= 90 ? 'tight' : percent >= 50 ? 'mid' : percent > 0 ? 'low' : '';
                    const active = picked?.personId === person.id && picked.weekStart === week;
                    const selectedPerson = selection?.kind === 'person' && selection.id === person.id;
                    return (
                      <td key={week} data-entity={person.id} data-week={week}>
                        <button
                          type="button"
                          className={`cell-btn ${level} ${active || (selectedPerson && over && peak?.peakWeek === week) ? 'picked' : ''}`}
                          data-over={isOverAllocated(hours, person.weeklyCapacityHours) ? 'true' : undefined}
                          title={hours > 0 ? `${person.name}, week of ${formatShort(week)}: ${formatHours(hours)}h, ${formatPercent(percent)}` : `${person.name}, week of ${formatShort(week)}: no hours`}
                          onClick={() => {
                            setSelection({ kind: 'person', id: person.id });
                            setPicked({ personId: person.id, weekStart: week });
                          }}
                        >
                          {hours > 0 ? formatPercent(percent) : ''}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="detail">
        {pickedPerson && picked ? (
          <>
            <strong>{pickedPerson.name}</strong>
            <span className="muted"> · week of {formatShort(picked.weekStart)} · {formatHours(pickedCell?.hours ?? 0)}h / {formatHours(pickedPerson.weeklyCapacityHours)}h ({formatPercent(loadPercent(pickedCell?.hours ?? 0, pickedPerson.weeklyCapacityHours))})</span>
            {pickedPerson.notes ? <p className="person-notes-full">{pickedPerson.notes}</p> : null}
            {pickedCell && pickedCell.tasks.length > 0 ? (
              <ul>
                {pickedCell.tasks.map((task) => (
                  <li key={task.taskId}>
                    {task.taskName} · {task.projectName} · {formatHours(task.hours)}h
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No assigned hours this week.</p>
            )}
          </>
        ) : (
          <p className="muted">Select a cell to see which tasks consume that week. People with the highest peak are listed first.</p>
        )}
      </div>
    </div>
  );
}
