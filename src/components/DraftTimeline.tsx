import { useState, type ReactNode } from 'react';
import { stableStringify } from '../logic/draft';
import type { Program, Task, Deliverable } from '../types';
import { taskColor } from '../logic/cycle';
import { diffDays, taskEnd } from '../logic/dates';

type Item = Task | Deliverable;

function items(plan: Program) {
  const map = new Map<string, Item>();
  for (const order of plan.taskOrders) {
    for (const project of order.projects) {
      for (const item of [...project.tasks, ...project.deliverables]) map.set(item.id, item);
    }
  }
  return map;
}

function fingerprint(item?: Item) {
  if (!item || 'start' in item) return stableStringify(item);
  return stableStringify({ ...item, linkedTaskId: item.linkedTaskId || undefined });
}

function start(item: Item) {
  return 'start' in item ? item.start : item.date;
}

export function timelineChanges(base: Program, draft: Program) {
  const before = items(base);
  const after = items(draft);
  const changes = new Map<string, { old?: Item; current?: Item }>();
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(id);
    const current = after.get(id);
    if (fingerprint(old) !== fingerprint(current)) changes.set(id, { old, current });
  }
  return changes;
}

export function DraftTimeline({ base, draft, children }: { base: Program; draft: Program; children?: ReactNode }) {
  const [visual, setVisual] = useState(true);
  const rows = [...timelineChanges(base, draft)];
  const dates = rows.flatMap(([, pair]) => Object.values(pair).flatMap((item) =>
    !item ? [] : 'start' in item ? [item.start, taskEnd(item.start, item.durationDays)] : [item.date])).sort();
  const origin = dates[0];
  const end = dates[dates.length - 1];
  const days = origin ? diffDays(origin, end) + 1 : 1;

  function marker(item: Item, ghost: boolean) {
    const left = diffDays(origin, start(item)) * 100 / days + '%';
    const title = (ghost ? 'Original ' : 'Draft ') + start(item);
    return 'start' in item
      ? <i title={title} className={ghost ? 'bar ghost' : 'bar'} style={{
          left, width: item.durationDays * 100 / days + '%', background: ghost ? undefined : taskColor(item),
        }} />
      : <i title={title} className={ghost ? 'diamond ghost' : 'diamond'} style={{ left }} />;
  }

  return (
    <>
      <button type="button" onClick={() => setVisual(!visual)}>
        {visual ? (children ? 'Show change list' : 'Hide timeline') : 'Show timeline'}
      </button>
      {visual && rows.length ? (
        <div className="draft-timeline compare-scroll">
          <p>Original outlines · Draft fills · {origin} to {end}</p>
          {rows.map(([id, { old, current }]) => (
            <div className="draft-track" key={id}>
              <span>{!old ? 'Added · ' : !current ? 'Removed · ' : ''}{(current ?? old)?.name}</span>
              <div>
                {old && marker(old, true)}
                {current && marker(current, false)}
              </div>
            </div>
          ))}
        </div>
      ) : children}
    </>
  );
}
