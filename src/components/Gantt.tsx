import { Menu } from './Menu';
import { loadTimeline, saveTimeline } from '../logic/layout';
import { timelineChanges } from './DraftTimeline';
import { useLayout } from './LayoutContext';
import { Splitter } from './Splitter';
import { printScale } from '../logic/print';
import { dayShading } from './dayShading';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { collapseGantt, toggleCollapsed } from '../logic/collapse';
import { assignLanes, laneLabelBox, laneTop, lanesHeight, LANE_PITCH } from '../logic/lanes';
import { CYCLE_SHADES, taskColor, cycleColor, dragDayDelta, resolveCycle, timelineContentX } from '../logic/cycle';
import { clampPxPerDay, MAX_PX_PER_DAY, MIN_PX_PER_DAY, nextPxPerDay, scrollLeftAfterZoom, timelineWheelPreventsPageZoom } from '../logic/zoom';
import { addDays, diffDays, formatDayMonth, formatDelta, formatMonth, formatShort, maxIso, minIso, startOfWeek, taskEnd, todayIso } from '../logic/dates';
import { formatHours } from '../logic/format';
import { applyMove } from '../logic/move';
import { personName, plannedHours } from '../logic/tree';
import { useStore, type Selection } from '../store';
import type { Deliverable, Program, Project, Task, TaskOrder } from '../types';


const HEAD = 52;

interface Row {
  key: string;
  kind: 'to' | 'project' | 'task' | 'milestones';
  depth: number;
  title: string;
  sub: string;
  taskOrder: TaskOrder;
  project?: Project;
  task?: Task;
  selection: Selection;
}

interface Preview {
  kind: 'task' | 'project' | 'deliverable';
  id: string;
  delta: number;
}

function boundsOf(program: Program): { start: string; end: string } {
  const dates: string[] = [];
  for (const taskOrder of program.taskOrders) {
    dates.push(taskOrder.popStart, taskOrder.popEnd);
    for (const project of taskOrder.projects) {
      dates.push(project.popStart, project.popEnd);
      for (const task of project.tasks) dates.push(task.start, taskEnd(task.start, task.durationDays));
      for (const deliverable of project.deliverables) dates.push(deliverable.date);
    }
  }
  const start = minIso(dates);
  const end = maxIso(dates);
  if (!start || !end) {
    const today = todayIso();
    return { start: addDays(today, -14), end: addDays(today, 60) };
  }
  return { start: addDays(start, -7), end: addDays(end, 14) };
}

export function buildRows(program: Program, collapsed: Record<string, boolean>, query: string): Row[] {
  const needle = query.trim().toLowerCase();
  const rows: Row[] = [];
  for (const taskOrder of program.taskOrders) {
    const orderHit = `${taskOrder.number} ${taskOrder.title}`.toLowerCase().includes(needle);
    const visibleProjects = taskOrder.projects.filter((project) => {
      if (!needle) return true;
      if (orderHit) return true;
      if (`${project.code} ${project.name}`.toLowerCase().includes(needle)) return true;
      return project.tasks.some((task) => task.name.toLowerCase().includes(needle));
    });
    if (needle && visibleProjects.length === 0) continue;
    const planned = plannedHours(taskOrder.projects.flatMap((project) => project.tasks));
    rows.push({
      key: taskOrder.id,
      kind: 'to',
      depth: 0,
      title: `${taskOrder.number} · ${taskOrder.title}`,
      sub: `${formatHours(planned)} / ${formatHours(taskOrder.ceilingHours)}h ceiling · ${taskOrder.projects.length} projects`,
      taskOrder,
      selection: { kind: 'task-order', id: taskOrder.id },
    });
    if (collapsed[taskOrder.id]) continue;
    for (const project of visibleProjects) {
      const projectHit = orderHit || `${project.code} ${project.name}`.toLowerCase().includes(needle);
      rows.push({
        key: project.id,
        kind: 'project',
        depth: 1,
        title: project.name,
        sub: `${project.code} · ${formatShort(project.popStart)} – ${formatShort(project.popEnd)}`,
        taskOrder,
        project,
        selection: { kind: 'project', id: project.id },
      });
      if (collapsed[project.id]) continue;
      for (const task of project.tasks) {
        if (needle && !projectHit && !task.name.toLowerCase().includes(needle)) continue;
        const names = task.assignments.map((assignment) => personName(program, assignment.personId)).join(', ');
        rows.push({
          key: task.id,
          kind: 'task',
          depth: 2,
          title: task.name,
          sub: `${task.durationDays}d · ${formatHours(task.hours)}h${names ? ` · ${names}` : ''}`,
          taskOrder,
          project,
          task,
          selection: { kind: 'task', id: task.id },
        });
      }
      if (project.deliverables.length > 0 && (!needle || projectHit)) {
        rows.push({
          key: `miles-${project.id}`,
          kind: 'milestones',
          depth: 2,
          title: 'Deliverables',
          sub: `${project.deliverables.length}`,
          taskOrder,
          project,
          selection: { kind: 'project', id: project.id },
        });
      }
    }
  }
  return rows;
}

function monthEnd(iso: string): string {
  const [year, month] = iso.split('-').map(Number);
  const last = new Date(year!, month!, 0);
  const mm = String(last.getMonth() + 1).padStart(2, '0');
  const dd = String(last.getDate()).padStart(2, '0');
  return `${last.getFullYear()}-${mm}-${dd}`;
}

export function Gantt() {
  const { layout: { labelWidth }, mode, setMode, target } = useLayout();
  const { program, activeDraft, planFile, selection: savedSelection, setSelection: select, setStatus, impact, showPrevious, pendingMove, stageMove, cancelMove, confirmMove } = useStore();
  const focused = mode === 'focus';
  const [localSelection, setLocalSelection] = useState<Selection | null>(null);
  useEffect(() => {
    if (!focused) setLocalSelection(null);
  }, [focused]);
  const selection = focused && localSelection ? localSelection : savedSelection;
  function setSelection(next: Selection) {
    if (!focused) return select(next);
    setLocalSelection(next);
    return true;
  }
  const planId = planFile?.planId ?? program!.id;
  const [initial] = useState(() => loadTimeline(planId));
  const [layers, setLayers] = useState({ Dependencies: true, Deliverables: true, 'Periods of performance': true, Legend: false });
  const [showDraft, setShowDraft] = useState(true);
  const base = activeDraft && showDraft ? planFile : null;
  const changes = useMemo(() => base && program ? timelineChanges(base, program) : null, [base, program]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(initial.collapsed);
  const [query, setQuery] = useState('');
  const [pxPerDay, setPxPerDay] = useState(clampPxPerDay(initial.zoom));
  const preview = pendingMove && pendingMove.delta !== 0
    ? { kind: pendingMove.kind, id: pendingMove.id, delta: pendingMove.delta }
    : null;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [timelineView, setTimelineView] = useState({ scrollLeft: 0, width: 0 });
  useEffect(() => {
    const media = window.matchMedia('print');
    function prepare() {
      const scroller = scrollRef.current;
      const canvas = scroller?.querySelector<HTMLElement>('.gantt-canvas');
      if (!scroller || !canvas) return;
      const width = canvas.scrollWidth;
      // Before print layout takes effect, assume landscape Letter at 96 CSS px/in.
      const page = media.matches ? document.body.clientWidth : (11 - 0.8) * 96;
      scroller.style.setProperty('--print-width', width + 'px');
      scroller.style.setProperty('--print-scale', String(printScale(width, page)));
    }
    function clear() {
      scrollRef.current?.style.removeProperty('--print-width');
      scrollRef.current?.style.removeProperty('--print-scale');
    }
    function change() {
      if (media.matches) prepare();
      else clear();
    }
    window.addEventListener('beforeprint', prepare);
    window.addEventListener('afterprint', clear);
    media.addEventListener('change', change);
    return () => {
      window.removeEventListener('beforeprint', prepare);
      window.removeEventListener('afterprint', clear);
      media.removeEventListener('change', change);
    };
  }, []);
  const pxRef = useRef(pxPerDay);
  const didScroll = useRef(false);
  const dragCleanup = useRef<(() => void) | null>(null);
  const pendingScroll = useRef<number | null>(null);
  pxRef.current = pxPerDay;

  useEffect(() => () => dragCleanup.current?.(), []);
  useEffect(() => {
    const el = scrollRef.current!;
    const save = () => saveTimeline(planId, { collapsed, zoom: pxPerDay, left: el.scrollLeft, top: el.scrollTop });
    save();
    el.addEventListener('scroll', save);
    return () => el.removeEventListener('scroll', save);
  }, [collapsed, pxPerDay, planId]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onWheel = (event: WheelEvent) => {
      const zooming = timelineWheelPreventsPageZoom(event);
      const panning = event.shiftKey && !zooming;
      if (!zooming && !panning) return;
      event.preventDefault();
      if (panning) {
        scroller.scrollLeft += event.deltaY !== 0 ? event.deltaY : event.deltaX;
        return;
      }
      const current = pxRef.current;
      const next = nextPxPerDay(current, event.deltaY);
      if (next === current) return;
      const viewportX = event.clientX - scroller.getBoundingClientRect().left;
      pendingScroll.current = scrollLeftAfterZoom({
        pxPerDay: current,
        nextPxPerDay: next,
        viewportX,
        scrollLeft: scroller.scrollLeft,
      });
      setPxPerDay(next);
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [program?.id]);

  useEffect(() => {
    if (pendingScroll.current == null) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.scrollLeft = pendingScroll.current;
    pendingScroll.current = null;
  }, [pxPerDay]);

  const shown = useMemo(() => {
    if (!program || !pendingMove || pendingMove.delta === 0) return program;
    return applyMove(program, pendingMove).program;
  }, [pendingMove, program]);

  const rows = useMemo(() => (shown ? buildRows(shown, collapsed, query)
    .filter(row => layers.Deliverables || row.kind !== 'milestones') : []), [shown, collapsed, query, layers.Deliverables]);
  const rowMetrics = useMemo(() => rows.map((row) => ({ height: lanesHeight(laneCountForRow(row, collapsed)) })), [rows, collapsed]);
  const rowTops = useMemo(() => {
    const tops: number[] = [];
    let y = 0;
    for (const metric of rowMetrics) {
      tops.push(y);
      y += metric.height;
    }
    return tops;
  }, [rowMetrics]);
  const bodyHeight = rowTops.length === 0 ? 0 : rowTops[rowTops.length - 1]! + rowMetrics[rowMetrics.length - 1]!.height;
  const bounds = useMemo(() => {
    const range = boundsOf(shown ?? program!);
    if (!base) return range;
    const old = boundsOf(base);
    return { start: minIso([range.start, old.start])!, end: maxIso([range.end, old.end])! };
  }, [shown, program, base]);
  const dayCount = Math.max(1, diffDays(bounds.start, bounds.end) + 1);
  const timelineWidth = dayCount * pxPerDay;
  const showDays = pxPerDay >= 6;
  const shading = useMemo(
    () => showDays ? dayShading(bounds.start, bounds.end, pxPerDay) : null,
    [showDays, bounds.start, bounds.end, pxPerDay],
  );

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const update = () => setTimelineView({ scrollLeft: scroller.scrollLeft, width: scroller.clientWidth });
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [program?.id]);

  useLayoutEffect(() => {
    if (didScroll.current) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    didScroll.current = true;
    const today = todayIso();
    const x = diffDays(bounds.start, today) * pxPerDay;
    scroller.scrollLeft = initial.left ?? Math.max(0, x - scroller.clientWidth * 0.33);
    scroller.scrollTop = initial.top ?? 0;
  }, [bounds.start, pxPerDay]);

  useLayoutEffect(() => {
    if (target?.view !== 'gantt') return;
    setQuery('');
    setCollapsed({});
    setLayers(previous => ({ ...previous, Deliverables: true }));
  }, [target]);

  useLayoutEffect(() => {
    if (target?.view !== 'gantt' || !scrollRef.current) return;
    const el = scrollRef.current;
    const index = rows.findIndex(row => row.key === target.selection.id ||
      (row.kind === 'milestones' && row.project?.deliverables.some(d => d.id === target.selection.id)));
    if (index < 0) return;
    el.scrollTop = rowTops[index]! - (el.clientHeight - HEAD) / 2;
    el.scrollLeft = diffDays(bounds.start, target.date) * pxPerDay - (el.clientWidth - labelWidth) / 2;
  }, [target, rows, rowTops, bounds.start, pxPerDay, labelWidth]);

  if (!program || !shown) return null;

  const months: { label: string; x: number; width: number }[] = [];
  let cursor = bounds.start;
  while (cursor <= bounds.end) {
    const end = monthEnd(cursor) < bounds.end ? monthEnd(cursor) : bounds.end;
    const width = (diffDays(cursor, end) + 1) * pxPerDay;
    months.push({ label: formatMonth(cursor), x: diffDays(bounds.start, cursor) * pxPerDay, width });
    cursor = addDays(end, 1);
  }
  const weeks: { label: string; x: number }[] = [];
  let week = startOfWeek(bounds.start);
  while (week <= bounds.end) {
    if (week >= bounds.start) weeks.push({ label: formatDayMonth(week), x: diffDays(bounds.start, week) * pxPerDay });
    week = addDays(week, 7);
  }

  const rowIndex = new Map(rows.map((row, index) => [row.key, index]));
  const selectedId = selection?.id ?? '';
  const moved = new Set(impact?.moves.map((move) => move.taskId) ?? []);
  const conflictTasks = new Set(
    (impact?.warnings ?? []).flatMap((warning) => (warning.kind === 'outside-pop' && warning.entity === 'task' ? [warning.id] : [])),
  );
  const conflictDeliverables = new Set(
    (impact?.warnings ?? []).flatMap((warning) => (warning.kind === 'outside-pop' && warning.entity === 'deliverable' ? [warning.id] : [])),
  );

  function xOf(iso: string): number {
    return diffDays(bounds.start, iso) * pxPerDay;
  }

  function fit() {
    const scroller = scrollRef.current;
    const width = Math.max(480, (scroller?.clientWidth ?? 1100) - labelWidth - 24);
    setPxPerDay(Math.max(MIN_PX_PER_DAY, Math.min(MAX_PX_PER_DAY, Math.round((width / dayCount) * 10) / 10)));
  }

  function beginDrag(event: ReactPointerEvent<HTMLButtonElement>, kind: 'task' | 'project' | 'deliverable', id: string) {
    if (event.button !== 0) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    event.preventDefault();
    event.stopPropagation();
    scroller.focus({ preventScroll: true });
    if (!setSelection({ kind, id })) return;
    const baseDelta = !activeDraft && pendingMove && pendingMove.kind === kind && pendingMove.id === id ? pendingMove.delta : 0;
    const pointerId = event.pointerId;
    const originScrollLeft = scroller.scrollLeft;
    const originScrollTop = scroller.scrollTop;
    const originX = timelineContentX(event.clientX, scroller.getBoundingClientRect().left, originScrollLeft);
    try {
      event.currentTarget.setPointerCapture(pointerId);
    } catch {
      // Window listeners still track the pointer if capture is unavailable.
    }
    scroller.classList.add('dragging');
    let delta = 0;
    let stopped = false;
    const lockScroll = () => {
      if (scroller.scrollLeft !== originScrollLeft) scroller.scrollLeft = originScrollLeft;
      if (scroller.scrollTop !== originScrollTop) scroller.scrollTop = originScrollTop;
    };
    const blockWheel = (ev: WheelEvent) => {
      ev.preventDefault();
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      ev.preventDefault();
      lockScroll();
      const x = timelineContentX(ev.clientX, scroller.getBoundingClientRect().left, scroller.scrollLeft);
      const next = dragDayDelta(originX, x, pxRef.current);
      if (next !== delta) {
        delta = next;
        const total = baseDelta + delta;
        if (total === 0) cancelMove();
        else stageMove({ kind, id, delta: total }, true);
      }
    };
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId || stopped) return;
      end();
      // In a draft, a drag goes straight into the draft as one undo step and
      // the impact readout opens in its Undo / Dismiss state. The committed
      // plan keeps the explicit Confirm / Cancel step.
      if (activeDraft && delta !== 0) confirmMove();
    };
    const end = () => {
      if (stopped) return;
      stopped = true;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      scroller.removeEventListener('wheel', blockWheel);
      scroller.removeEventListener('scroll', lockScroll);
      scroller.classList.remove('dragging');
      dragCleanup.current = null;
    };
    dragCleanup.current = end;
    scroller.addEventListener('wheel', blockWheel, { passive: false });
    scroller.addEventListener('scroll', lockScroll);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }

  function onKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!selection || (selection.kind !== 'task' && selection.kind !== 'project')) return;
    const step = event.shiftKey ? 7 : 1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? step : -step;
      const base = !activeDraft && pendingMove && pendingMove.kind === selection.kind && pendingMove.id === selection.id ? pendingMove.delta : 0;
      stageMove({ kind: selection.kind, id: selection.id, delta: base + delta });
      if (activeDraft) confirmMove();
    }
  }

  const original = program;
  const todayX = xOf(todayIso());
  const showToday = todayIso() >= bounds.start && todayIso() <= bounds.end;

  const arrows: { d: string; key: string; active: boolean }[] = [];
  for (const row of rows) {
    if (!row.task) continue;
    const succIndex = rowIndex.get(row.task.id);
    if (succIndex === undefined) continue;
    for (const dep of row.task.dependencies) {
      const predIndex = rowIndex.get(dep.predecessorId);
      const predRow = rows.find((item) => item.task?.id === dep.predecessorId);
      if (predIndex === undefined || !predRow?.task) continue;
      const x1 = xOf(addDays(taskEnd(predRow.task.start, predRow.task.durationDays), 1));
      const x2 = xOf(row.task.start);
      const y1 = rowTops[predIndex]! + rowMetrics[predIndex]!.height / 2;
      const y2 = rowTops[succIndex]! + rowMetrics[succIndex]!.height / 2;
      arrows.push({
        key: `${dep.predecessorId}-${row.task.id}-${dep.type}`,
        d: arrowPath(x1, y1, x2, y2),
        active: selectedId === row.task.id || selectedId === dep.predecessorId,
      });
    }
  }

  return (
    <div className={`gantt ${layers.Deliverables ? '' : 'hide-miles'} ${layers['Periods of performance'] ? '' : 'hide-pop'}`} style={{ "--label": `${labelWidth}px` } as React.CSSProperties}>
      <div className="toolbar">
        <input
          type="search"
          placeholder="Filter"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Filter the timeline"
        />
        <Menu label="View" items={[
          ...(['task-orders', 'projects', 'expanded'] as const).map(level => ({
            label: level === 'task-orders' ? 'Task orders' : level === 'projects' ? 'Projects' : 'All tasks',
            testId: 'collapse-level-' + level,
            run: () => setCollapsed(current => collapseGantt(current, program.taskOrders.map(o => o.id),
              program.taskOrders.flatMap(o => o.projects.map(p => p.id)), level)),
          })),
          null,
          ...Object.keys(layers).map(name => {
            const key = name as keyof typeof layers;
            return { label: `${layers[key] ? '✓ ' : ''}${name}`, run: () => setLayers({ ...layers, [key]: !layers[key] }) };
          }),
          ...(activeDraft ? [{ label: `${showDraft ? '✓ ' : ''}Draft outlines`, run: () => setShowDraft(!showDraft) }] : []),
        ]} />
        <div className="zoom">
          <button type="button" onClick={() => setPxPerDay((value) => Math.max(MIN_PX_PER_DAY, Math.round(value / 1.25 * 10) / 10))} aria-label="Zoom out">−</button>
          <button type="button" onClick={() => setPxPerDay((value) => Math.min(MAX_PX_PER_DAY, Math.round(value * 1.25 * 10) / 10))} aria-label="Zoom in">+</button>
          <button type="button" onClick={fit}>Fit</button>
        </div>
        <button onClick={() => {
          const today = todayIso();
          if (today < addDays(bounds.start, 7) || today > addDays(bounds.end, -14)) {
            setStatus('Today is outside the plan range.');
            return;
          }
          const el = scrollRef.current!;
          el.scrollLeft = xOf(today) - (el.clientWidth - labelWidth) / 2;
        }}>Today</button>
        <button title="Toggle focus (F)" aria-keyshortcuts="F" onClick={() => setMode(focused ? 'normal' : 'focus')}>
          {focused ? 'Exit focus' : 'Focus'}
        </button>
        <Menu label="More" items={[
          { label: 'Print', run: () => window.print() },
          { label: 'Interaction help', run: () => setStatus('Drag a bar to shift it. Arrow keys nudge the selection. F toggles focus. Escape exits.') },
        ]} />
        {preview && <span className="muted">Preview {formatDelta(preview.delta)}</span>}
        <div className="legend" hidden={!layers.Legend}>
          <span><i className="swatch pop" /> PoP</span>
          <span><i className="swatch mile" /> Deliverable</span>
          <span><i className="swatch" style={{ background: '#8d2f2c' }} /> Today</span>
          <span><i className="swatch" style={{ background: CYCLE_SHADES.planning[0] }} /> Planning</span>
          <span><i className="swatch" style={{ background: CYCLE_SHADES.reporting[0] }} /> Reporting</span>
          <span><i className="swatch" style={{ background: CYCLE_SHADES.execution[0] }} /> Execution</span>
          <span><i className="swatch" style={{ background: CYCLE_SHADES.other[0] }} /> Other</span>
          <span className="muted">Repeats of a cycle use a darker shade.</span>
        </div>
      </div>
      <div
        className="gantt-scroll"
        ref={scrollRef}
        data-testid="gantt"
        tabIndex={0}
        role="region"
        aria-label="Task order timeline"
        onMouseDown={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest('input, textarea, select, [role=separator]')) return;
          event.currentTarget.focus();
        }}
        onKeyDown={onKey}
      >
        <div className="gantt-canvas" style={{ ...shading?.style, width: labelWidth + timelineWidth, minHeight: HEAD + bodyHeight }}>
          <div className="gantt-head" style={{ width: labelWidth + timelineWidth }}>
            <div className="gantt-label">Task order / project / task<Splitter field="labelWidth" /></div>
            <div className="gantt-time" style={{ width: timelineWidth }}>
              {months.map((month) => (
                <div key={month.label + month.x} className="month-band" style={{ left: month.x, width: month.width }}>{month.label}</div>
              ))}
              {showDays && weeks.map((item) => (
                <div key={item.label + item.x} className="week-band" style={{ left: item.x }}>{item.label}</div>
              ))}
              {shading?.titles}
            </div>
          </div>
          {rows.map((row, index) => {
            const selected = selection?.kind === row.selection.kind && selection.id === row.selection.id;
            return (
              <div key={row.key} className={`gantt-row ${row.kind} ${selected ? 'selected' : ''} ${row.kind === 'project' && collapsed[row.key] ? 'collapsed' : ''}`} style={{ height: rowMetrics[index]?.height }}>
                <div className="gantt-label" style={{ paddingLeft: 8 + row.depth * 14 }}>
                  {(row.kind === 'to' || row.kind === 'project') && (
                    <button
                      type="button"
                      className="chevron"
                      aria-expanded={!collapsed[row.key]}
                      aria-label={`${collapsed[row.key] ? 'Expand' : 'Collapse'} ${row.title}`}
                      data-testid={`collapse-${row.key}`}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        setCollapsed((current) => toggleCollapsed(current, row.key));
                      }}
                    >
                      {collapsed[row.key] ? '▸' : '▾'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="label-text"
                    style={{ background: 'transparent', border: 0, textAlign: 'left', padding: 0, minWidth: 0 }}
                    onClick={() => setSelection(row.selection)}
                  >
                    <strong>{row.title}</strong>
                    <span>{row.sub}</span>
                  </button>
                </div>
                <div className="gantt-time" style={{ width: timelineWidth }}>
                  {row.kind === 'to' && (
                    collapsed[row.taskOrder.id] ? (
                      <OrderSummary
                        taskOrder={row.taskOrder}
                        pxPerDay={pxPerDay}
                        origin={bounds.start}
                        view={{ ...timelineView, labelWidth }}
                        selectedId={selectedId}
                        onSelectProject={(id) => setSelection({ kind: 'project', id })}
                        onSelectDeliverable={(id) => setSelection({ kind: 'deliverable', id })}
                      />
                    ) : (
                      <div
                        className="pop-band"
                        style={{ left: xOf(row.taskOrder.popStart), width: (diffDays(row.taskOrder.popStart, row.taskOrder.popEnd) + 1) * pxPerDay }}
                        title={`${row.taskOrder.number} PoP ${formatShort(row.taskOrder.popStart)} – ${formatShort(row.taskOrder.popEnd)}`}
                      />
                    )
                  )}
                  {row.kind === 'project' && row.project && (
                    <ProjectBar
                      project={row.project}
                      collapsed={Boolean(collapsed[row.project.id])}
                      pxPerDay={pxPerDay}
                      origin={bounds.start}
                      view={{ ...timelineView, labelWidth }}
                      conflictDeliverables={conflictDeliverables}
                      selectedId={selectedId}
                      onDrag={(event) => beginDrag(event, 'project', row.project!.id)}
                      onSelectTask={(id) => setSelection({ kind: 'task', id })}
                      onDragDeliverable={(event, id) => beginDrag(event, 'deliverable', id)}
                    />
                  )}
                  {row.kind === 'task' && row.task && (
                    <TaskBars
                      task={row.task}
                      color={taskColor(row.task)}
                      pxPerDay={pxPerDay}
                      origin={bounds.start}
                      moved={moved.has(row.task.id)}
                      conflict={conflictTasks.has(row.task.id)}
                      previous={preview ? undefined : changes?.get(row.task.id)?.old}
                      ghostStart={activeDraft && !preview ? null : ghostStart(original, shown, row.task.id, impact, showPrevious, preview)}
                      onDrag={(event) => beginDrag(event, 'task', row.task!.id)}
                    />
                  )}
                  {row.kind === 'milestones' && row.project && row.project.deliverables.map((deliverable, index) => {
                    const old = changes?.get(deliverable.id)?.old;
                    const ghost = activeDraft && !preview ? old && 'date' in old && old.date : ghostDeliverable(original, deliverable.id, impact, showPrevious, preview);
                    return (
                      <span key={deliverable.id}>
                        {ghost && ghost !== deliverable.date && (
                          <i className="diamond ghost" style={{ left: xOf(ghost) + pxPerDay / 2 + index * 3 }} />
                        )}
                        <button
                          type="button"
                          className={`diamond ${conflictDeliverables.has(deliverable.id) ? 'conflict' : ''}`}
                          style={{ left: xOf(deliverable.date) + pxPerDay / 2 + index * 3, background: conflictDeliverables.has(deliverable.id) ? undefined : undefined }}
                          title={`${deliverable.name} · ${formatShort(deliverable.date)}`}
                          aria-label={`${deliverable.name}, ${formatShort(deliverable.date)}`}
                          onPointerDown={(event) => beginDrag(event, 'deliverable', deliverable.id)}
                        />
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <svg className="deps" style={{ left: labelWidth, top: HEAD, width: timelineWidth, height: bodyHeight }} aria-hidden="true">
            <defs>
              <marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
                <path d="M0,0 L7,3 L0,6 Z" fill="#8b97a3" />
              </marker>
            </defs>
            {layers.Dependencies && arrows.map((arrow) => (
              <path key={arrow.key} d={arrow.d} className={arrow.active ? 'active' : undefined} markerEnd="url(#arrow)" />
            ))}
          </svg>
          {showToday && (
            <div className="today-line" style={{ left: labelWidth + todayX }}>
              <span>Today</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ghostStart(
  original: Program,
  shown: Program,
  taskId: string,
  impact: ReturnType<typeof useStore>['impact'],
  showPrevious: boolean,
  preview: Preview | null,
): string | null {
  const current = findTaskStart(shown, taskId);
  const previous = preview
    ? findTaskStart(original, taskId)
    : showPrevious
      ? impact?.moves.find((move) => move.taskId === taskId)?.from ?? null
      : null;
  if (!previous || !current || previous === current) return null;
  return previous;
}

function ghostDeliverable(
  original: Program,
  deliverableId: string,
  impact: ReturnType<typeof useStore>['impact'],
  showPrevious: boolean,
  preview: Preview | null,
): string | null {
  if (preview) {
    let previous: string | null = null;
    for (const taskOrder of original.taskOrders) {
      for (const project of taskOrder.projects) {
        const found = project.deliverables.find((item) => item.id === deliverableId);
        if (found) previous = found.date;
      }
    }
    return previous;
  }
  if (!showPrevious || !impact) return null;
  return impact.deliverableMoves.find((move) => move.id === deliverableId)?.from ?? null;
}

function findTaskStart(program: Program, taskId: string): string | null {
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      const task = project.tasks.find((item) => item.id === taskId);
      if (task) return task.start;
    }
  }
  return null;
}

function arrowPath(x1: number, y1: number, x2: number, y2: number): string {
  const stub = 12;
  if (Math.abs(y1 - y2) < 1) return `M ${x1} ${y1} H ${x2}`;
  if (x2 >= x1 + stub + 6) return `M ${x1} ${y1} H ${x1 + stub} V ${y2} H ${x2}`;
  const drop = y2 > y1 ? y1 + 14 : y1 - 14;
  return `M ${x1} ${y1} H ${x1 + stub} V ${drop} H ${Math.max(0, x2 - 10)} V ${y2} H ${x2}`;
}

function ProjectBar({
  project,
  collapsed,
  pxPerDay,
  origin,
  view,
  conflictDeliverables,
  selectedId,
  onDrag,
  onSelectTask,
  onDragDeliverable,
}: {
  project: Project;
  collapsed: boolean;
  pxPerDay: number;
  origin: string;
  view: { scrollLeft: number; width: number; labelWidth: number };
  conflictDeliverables: Set<string>;
  selectedId: string;
  onDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onSelectTask: (id: string) => void;
  onDragDeliverable: (event: ReactPointerEvent<HTMLButtonElement>, id: string) => void;
}) {
  const span = spanOf(project.tasks.map((task) => task.start), project.tasks.map((task) => taskEnd(task.start, task.durationDays)), project.popStart, project.popEnd);
  const left = diffDays(origin, span.start) * pxPerDay;
  const width = Math.max(pxPerDay, (diffDays(span.start, span.end) + 1) * pxPerDay);
  if (!collapsed) {
    return (
      <button
        type="button"
        className="bar project-bar"
        data-testid={`project-bar-${project.id}`}
        style={{ left, width, touchAction: 'none' }}
        title={`${project.name}. Drag to shift the project. ${formatShort(span.start)} – ${formatShort(span.end)}`}
        aria-label={`${project.name}, drag to shift the project`}
        onPointerDown={onDrag}
      >
        <span className="bar-caption">{width > 80 ? project.name : project.code}</span>
      </button>
    );
  }
  const segments = taskSegments(project, span.start, pxPerDay);
  const lanes = assignLanes(segments.map((segment) => ({ id: segment.id, start: segment.start, end: segment.end })));
  return (
    <>
      {segments.map((segment) => {
        const lane = lanes.get(segment.id)?.lane ?? 0;
        const obstacles = project.deliverables.map((deliverable) => diffDays(segment.start, deliverable.date) * pxPerDay + pxPerDay / 2);
        const label = clippedLabel(segment.name, segment.name, segment.width, obstacles, 72, labelWindow(left + segment.left, view));
        return (
          <div
            key={segment.id}
            className={`lane-shell ${selectedId === segment.id ? 'moved' : ''}`}
            data-testid={`lane-task-${segment.id}`}
            style={{ left: left + segment.left, width: segment.width, top: laneTop(lane), height: LANE_PITCH - 4, background: segment.color }}
            aria-label={segment.name}
            title={`${segment.name} · ${segment.cycle}`}
            onClick={() => onSelectTask(segment.id)}
          >
            <button
              type="button"
              className="lane-hit"
              data-cycle={segment.cycle}
              title={`${segment.name} · ${segment.cycle}`}
              onClick={() => onSelectTask(segment.id)}
            />
            {label && (
              <span className="lane-label" style={{ left: label.left, width: label.width }} title={segment.name}>
                {label.text}
              </span>
            )}
          </div>
        );
      })}
      {project.deliverables.map((deliverable) => {
        const lane = deliverable.linkedTaskId ? lanes.get(deliverable.linkedTaskId)?.lane ?? 0 : 0;
        return (
          <button
            key={deliverable.id}
            type="button"
            className={`diamond lane-diamond ${conflictDeliverables.has(deliverable.id) ? 'conflict' : ''}`}
            style={{ left: diffDays(origin, deliverable.date) * pxPerDay + pxPerDay / 2, top: laneTop(lane) + 2 }}
            title={`${deliverable.name} · ${formatShort(deliverable.date)}`}
            aria-label={`${deliverable.name}, ${formatShort(deliverable.date)}`}
            onPointerDown={(event) => onDragDeliverable(event, deliverable.id)}
          />
        );
      })}
    </>
  );
}

function OrderSummary({
  taskOrder,
  pxPerDay,
  origin,
  view,
  selectedId,
  onSelectProject,
  onSelectDeliverable,
}: {
  taskOrder: TaskOrder;
  pxPerDay: number;
  origin: string;
  view: { scrollLeft: number; width: number; labelWidth: number };
  selectedId: string;
  onSelectProject: (id: string) => void;
  onSelectDeliverable: (id: string) => void;
}) {
  const spans = taskOrder.projects.map((project) => {
    const span = spanOf(project.tasks.map((task) => task.start), project.tasks.map((task) => taskEnd(task.start, task.durationDays)), project.popStart, project.popEnd);
    return { project, ...span };
  });
  const lanes = assignLanes(spans.map((item) => ({ id: item.project.id, start: item.start, end: item.end })));
  return (
    <>
      {spans.map((item) => {
        const lane = lanes.get(item.project.id)?.lane ?? 0;
        const left = diffDays(origin, item.start) * pxPerDay;
        const width = Math.max(pxPerDay, (diffDays(item.start, item.end) + 1) * pxPerDay);
        const segments = taskSegments(item.project, item.start, pxPerDay);
        const obstacles = item.project.deliverables.map((deliverable) => diffDays(item.start, deliverable.date) * pxPerDay + pxPerDay / 2);
        const label = clippedLabel(item.project.name, item.project.code, width, obstacles, 80, labelWindow(left, view));
        return (
          <div
            key={item.project.id}
            className={`lane-shell project-summary ${selectedId === item.project.id ? 'moved' : ''}`}
            data-testid={`lane-project-${item.project.id}`}
            style={{ left, width, top: laneTop(lane), height: LANE_PITCH - 4 }}
            aria-label={item.project.name}
            title={item.project.name}
            onClick={() => onSelectProject(item.project.id)}
          >
            <button
              type="button"
              className="lane-hit"
              title={item.project.name}
              onClick={() => onSelectProject(item.project.id)}
            >
              <span className="segments" aria-hidden="true">
                {segments.map((segment) => (
                  <i key={segment.id} className="segment" style={{ left: segment.left, width: segment.width, background: segment.color }} />
                ))}
              </span>
            </button>
            {label && (
              <span className="lane-label" data-testid={`lane-label-${item.project.id}`} style={{ left: label.left, width: label.width }} title={item.project.name}>
                {label.text}
              </span>
            )}
          </div>
        );
      })}
      {taskOrder.projects.flatMap((project) => {
        const lane = lanes.get(project.id)?.lane ?? 0;
        return project.deliverables.map((deliverable) => (
          <button
            key={deliverable.id}
            type="button"
            className="diamond lane-diamond"
            style={{ left: diffDays(origin, deliverable.date) * pxPerDay + pxPerDay / 2, top: laneTop(lane) + 2 }}
            aria-label={deliverable.name}
            title={`${deliverable.name} · ${formatShort(deliverable.date)}`}
            onClick={() => onSelectDeliverable(deliverable.id)}
          />
        ));
      })}
    </>
  );
}

function labelWindow(barLeft: number, view: { scrollLeft: number; width: number; labelWidth: number }): { start: number; end: number } | null {
  if (view.width <= view.labelWidth) return null;
  const visibleStart = view.scrollLeft;
  const visibleEnd = view.scrollLeft + view.width - view.labelWidth;
  return { start: visibleStart - barLeft, end: visibleEnd - barLeft };
}

function clippedLabel(
  name: string,
  short: string,
  barWidth: number,
  obstacles: number[],
  nameAt: number,
  view: { start: number; end: number } | null,
): { text: string; left: number; width: number } | null {
  const box = view ? laneLabelBox(barWidth, obstacles, view.start, view.end) : laneLabelBox(barWidth, obstacles);
  if (!box.show) return null;
  return { text: box.width > nameAt ? name : short, left: box.left, width: box.width };
}

function spanOf(starts: string[], ends: string[], fallbackStart: string, fallbackEnd: string): { start: string; end: string } {
  const start = starts.length ? starts.reduce((a, b) => (a < b ? a : b)) : fallbackStart;
  const end = ends.length ? ends.reduce((a, b) => (a > b ? a : b)) : fallbackEnd;
  return { start, end };
}

function laneCountForRow(row: Row, collapsed: Record<string, boolean>): number {
  if (row.kind === 'to' && collapsed[row.taskOrder.id]) {
    const spans = row.taskOrder.projects.map((project) => {
      const span = spanOf(project.tasks.map((task) => task.start), project.tasks.map((task) => taskEnd(task.start, task.durationDays)), project.popStart, project.popEnd);
      return { id: project.id, ...span };
    });
    return assignLanes(spans).get(spans[0]?.id ?? '')?.laneCount ?? 1;
  }
  if (row.kind === 'project' && row.project && collapsed[row.project.id]) {
    const items = row.project.tasks.map((task) => ({ id: task.id, start: task.start, end: taskEnd(task.start, task.durationDays) }));
    return assignLanes(items).get(items[0]?.id ?? '')?.laneCount ?? 1;
  }
  return 1;
}

function taskSegments(project: Project, barStart: string, pxPerDay: number) {
  const ordered = [...project.tasks].sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  const seen: Record<string, number> = {};
  return ordered.map((task, index) => {
    const cycle = resolveCycle(task);
    const occurrence = seen[cycle] ?? 0;
    seen[cycle] = occurrence + 1;
    return {
      id: task.id,
      name: task.name,
      cycle,
      color: cycleColor(cycle, occurrence),
      start: task.start,
      end: taskEnd(task.start, task.durationDays),
      left: diffDays(barStart, task.start) * pxPerDay,
      width: Math.max(pxPerDay, task.durationDays * pxPerDay),
      layer: index + 1,
    };
  });
}

function TaskBars({
  task,
  color,
  pxPerDay,
  origin,
  moved,
  conflict,
  previous,
  ghostStart: dragStart,
  onDrag,
}: {
  task: Task;
  color: string;
  pxPerDay: number;
  origin: string;
  moved: boolean;
  conflict: boolean;
  previous?: Task | Deliverable;
  ghostStart: string | null;
  onDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const prior = previous && 'start' in previous ? previous : undefined;
  const ghost = prior?.start ?? dragStart;
  const left = diffDays(origin, task.start) * pxPerDay;
  const width = Math.max(pxPerDay, task.durationDays * pxPerDay);
  return (
    <>
      {ghost && (
        <i
          className="bar ghost"
          style={{ left: diffDays(origin, ghost) * pxPerDay, width: Math.max(pxPerDay, (prior ?? task).durationDays * pxPerDay) }}
        />
      )}
      <button
        type="button"
        className={`bar ${moved ? 'moved' : ''} ${conflict ? 'conflict' : ''}`}
        style={{ left, width, background: color }}
        title={`${task.name}. ${formatShort(task.start)} – ${formatShort(taskEnd(task.start, task.durationDays))}. ${formatHours(task.hours)}h. Drag to shift.`}
        aria-label={`${task.name}, ${formatShort(task.start)} to ${formatShort(taskEnd(task.start, task.durationDays))}`}
        onPointerDown={onDrag}
      >
        {width > 72 ? task.name : ''}
      </button>
    </>
  );
}
