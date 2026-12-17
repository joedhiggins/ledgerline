import { CompareDialog } from './CompareDialog';
import { DraftReview } from './DraftReview';
import { useLayout } from './LayoutContext';
import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { diffDays, isIsoDate } from '../logic/dates';
import { dailyCapacityHours } from '../logic/people';
import { weeklyCapacityFromDaily } from '../logic/people';
import { formatHours, formatPercent, uid } from '../logic/format';
import { overAllocatedPeople } from '../logic/load';
import { detailsDraftState } from '../logic/details-draft';
import {
  addDeliverable,
  deleteDeliverable,
  deletePerson,
  deleteProject,
  deleteTask,
  deleteTaskOrder,
  deleteTemplate,
  updateDeliverable,
  updatePerson,
  updateProgramMeta,
  updateProject,
  updateTask,
  updateTaskOrder,
  updateTemplate,
} from '../logic/mutate';
import { categoryName, findDeliverable, findPerson, findProject, findTask, findTaskOrder, plannedHours } from '../logic/tree';
import { AutoHoursControl, CycleField } from './AutoHours';
import { useStore } from '../store';
import type { DependencyType, Program, TemplateStep } from '../types';

const DEP_TYPES: DependencyType[] = ['FS', 'SS', 'FF', 'SF'];

export function Inspector() {
  const { layout, update, mode, setMode, settingsRequest, requestSettings } = useLayout();
  const store = useStore();
  const program = store.program;
  const [tab, setTab] = useState('Details');
  const expanded = mode === 'expanded';
  const panel = useRef<HTMLElement>(null);
  const previousScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = panel.current!;
    if (expanded) {
      previousScroll.current = el.scrollTop;
      el.scrollTop = 0;
    } else if (previousScroll.current !== null) {
      el.scrollTop = previousScroll.current;
      previousScroll.current = null;
    }
  }, [expanded]);
  function show(name: string) {
    if (name !== 'Draft Review') store.closeReview();
    if (panel.current && name !== tab) panel.current.scrollTop = 0;
    setTab(name);
    setMode('normal');
    if (!layout.inspectorOpen) update({ inspectorOpen: true });
  }
  useEffect(() => {
    if (!settingsRequest) return;
    requestSettings(false);
    if (!store.selection) {
      show('Details');
      const settings = panel.current?.querySelector('details.program-settings');
      settings?.setAttribute('open', '');
      settings?.scrollIntoView({ block: 'nearest' });
    }
  }, [settingsRequest]);
  useEffect(() => {
    if (store.selection) show('Details');
  }, [store.selection]);
  useEffect(() => {
    if (store.reviewDraftId) show('Draft Review');
  }, [store.reviewDraftId]);
  useEffect(() => {
    if (store.compareView) show('Compare');
    else if (tab === 'Compare') show('Details');
  }, [store.compareView]);
  useEffect(() => {
    if (!store.drafts.length && tab === 'Draft Review') setTab('Details');
  }, [store.drafts.length]);
  if (!program) return null;
  const selection = store.selection;
  return (
    <aside ref={panel} className="inspector" aria-label="Editor" hidden={!layout.inspectorOpen} style={{ width: layout.inspectorWidth }}>
      {!expanded && (
        <>
          <button className="ghost collapse" aria-label="Hide inspector" onClick={() => update({ inspectorOpen: false })}>»</button>
          <div className="inspector-tabs">
            {['Details', ...(store.drafts.length ? ['Draft Review'] : []), ...(store.compareView ? ['Compare'] : [])].map(name =>
              <button key={name} aria-pressed={tab === name} onClick={() => show(name)}>{name}</button>)}
          </div>
        </>
      )}
      <div hidden={tab !== 'Draft Review'}>
        {tab === 'Draft Review' && <DraftReview onClose={() => show('Details')} />}
      </div>
      <div hidden={tab !== 'Compare'}>
        <button className="expand" onClick={() => setMode(expanded ? 'normal' : 'expanded')}>
          {expanded ? 'Exit expanded view' : 'Expand'}
        </button>
        <CompareDialog />
      </div>
      <div hidden={tab !== 'Details'} key={selection?.id ?? program.id}>
        {!selection && <ProgramForm program={program} />}
        {selection?.kind === 'task-order' && <OrderForm program={program} id={selection.id} />}
        {selection?.kind === 'project' && <ProjectForm program={program} id={selection.id} />}
        {selection?.kind === 'task' && <TaskForm program={program} id={selection.id} />}
        {selection?.kind === 'deliverable' && <DeliverableForm program={program} id={selection.id} />}
        {selection?.kind === 'person' && <PersonForm program={program} id={selection.id} />}
        {selection?.kind === 'template' && <TemplateForm program={program} id={selection.id} />}
      </div>
    </aside>
  );
}

function useDraft<T>(value: T | null, token: string): [T | null, (next: T) => void] {
  const { detailsDirty } = useStore();
  const [draft, setDraft] = useState(value);
  // Baseline is the value the form was last synced to. Only edits the user
  // typed (draft differs from baseline) count as dirty; outside changes such
  // as a staged drag preview or an auto-kept move re-sync an untouched form.
  const baseline = useRef(JSON.stringify(value));
  const latest = useRef(value);
  latest.current = value;
  const valueKey = JSON.stringify(value);
  const { dirty: touched, resync } = detailsDraftState(JSON.stringify(draft), baseline.current, valueKey);
  useEffect(() => {
    detailsDirty.current = touched;
    return () => { detailsDirty.current = false; };
  }, [touched, detailsDirty]);
  useEffect(() => {
    if (!resync) return;
    baseline.current = valueKey;
    setDraft(latest.current ? structuredClone(latest.current) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueKey]);
  useEffect(() => {
    const next = latest.current;
    baseline.current = JSON.stringify(next);
    setDraft(next ? structuredClone(next) : null);
  }, [token]);
  return [draft, setDraft];
}

function ProgramForm({ program }: { program: Program }) {
  const { apply, revision } = useStore();
  const [draft, setDraft] = useDraft({ name: program.name, summary: program.summary }, `${program.id}:${revision}`);
  if (!draft) return null;
  const over = overAllocatedPeople(program);
  const planned = plannedHours(program.taskOrders.flatMap((taskOrder) => taskOrder.projects.flatMap((project) => project.tasks)));
  const ceiling = program.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.ceilingHours, 0);
  return (
    <>
      <h2>{program.name}</h2>
      <details className="program-settings">
        <summary>Program settings</summary>
        <p className="muted">Select a row in the timeline or the plan list to edit it. Drag a bar to see the impact.</p>
        <label className="field">Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label className="field">Summary<textarea value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} /></label>
        <div className="form-actions">
          <button type="button" className="primary" onClick={() => apply(updateProgramMeta(program, draft), true)}>Save program</button>
        </div>
      </details>
      <h3>Snapshot</h3>
      <p>{formatHours(planned)}h planned across {formatHours(ceiling)}h of task-order ceiling.</p>
      {over.length > 0 ? (
        <ul>
          {over.slice(0, 3).map((peak) => (
            <li key={peak.personId}>{program.people.find((person) => person.id === peak.personId)?.name} peaks at {formatPercent(peak.peakPercent)}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nobody is over 100% in the current plan.</p>
      )}
    </>
  );
}

function OrderForm({ program, id }: { program: Program; id: string }) {
  const order = findTaskOrder(program, id);
  const { apply, revision, openDialog, setSelection } = useStore();
  const [draft, setDraft] = useDraft(order, `${id}:${revision}:${order?.number}`);
  if (!order || !draft) return <p>That task order is gone.</p>;
  return (
    <>
      <h2>{order.number}</h2>
      <p className="muted">{plannedHours(order.projects.flatMap((project) => project.tasks))}h planned</p>
      <label className="field">Number<input value={draft.number} onChange={(event) => setDraft({ ...draft, number: event.target.value })} /></label>
      <label className="field">Title<input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label className="field">PWS<input value={draft.pws} onChange={(event) => setDraft({ ...draft, pws: event.target.value })} /></label>
      <label className="field">PoP start<input type="date" value={draft.popStart} onChange={(event) => setDraft({ ...draft, popStart: event.target.value })} /></label>
      <label className="field">PoP end<input type="date" value={draft.popEnd} onChange={(event) => setDraft({ ...draft, popEnd: event.target.value })} /></label>
      <label className="field">Ceiling hours<input type="number" min={0} value={draft.ceilingHours} onChange={(event) => setDraft({ ...draft, ceilingHours: Number(event.target.value) })} /></label>
      <label className="field">Funded hours<input type="number" min={0} value={draft.fundedHours} onChange={(event) => setDraft({ ...draft, fundedHours: Number(event.target.value) })} /></label>
      <div className="form-actions">
        <button type="button" className="primary" onClick={() => apply(updateTaskOrder(program, id, draft), true)}>Save task order</button>
        <button type="button" onClick={() => openDialog({ type: 'add-project', taskOrderId: id })}>Add project</button>
        <button type="button" className="danger" onClick={() => { setSelection({ kind: 'task-order', id }); openDialog({ type: 'confirm-delete' }); }}>Delete</button>
      </div>
    </>
  );
}

function ProjectForm({ program, id }: { program: Program; id: string }) {
  const located = findProject(program, id);
  const { apply, revision, shiftProject, openDialog, setSelection } = useStore();
  const [draft, setDraft] = useDraft(
    located ? { ...located.project, taskOrderId: located.taskOrder.id } : null,
    `${id}:${revision}:${located?.project.name}`,
  );
  if (!located || !draft) return <p>That project is gone.</p>;
  const dirty =
    draft.name !== located.project.name ||
    draft.code !== located.project.code ||
    draft.summary !== located.project.summary ||
    draft.popStart !== located.project.popStart ||
    draft.popEnd !== located.project.popEnd ||
    draft.ceilingHours !== located.project.ceilingHours ||
    draft.fundedHours !== located.project.fundedHours ||
    draft.taskOrderId !== located.taskOrder.id;
  return (
    <>
      <h2>{located.project.name}</h2>
      <p className="muted">{plannedHours(located.project.tasks)}h planned · {located.project.tasks.length} tasks</p>
      <label className="field">Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label className="field">Code<input value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value })} /></label>
      <label className="field">Task order
        <select value={draft.taskOrderId} onChange={(event) => setDraft({ ...draft, taskOrderId: event.target.value })}>
          {program.taskOrders.map((taskOrder) => (
            <option key={taskOrder.id} value={taskOrder.id}>{taskOrder.number}</option>
          ))}
        </select>
      </label>
      <label className="field">Summary<textarea value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} /></label>
      <label className="field">PoP start<input type="date" value={draft.popStart} onChange={(event) => setDraft({ ...draft, popStart: event.target.value })} /></label>
      <label className="field">PoP end<input type="date" value={draft.popEnd} onChange={(event) => setDraft({ ...draft, popEnd: event.target.value })} /></label>
      <label className="field">Ceiling hours<input type="number" min={0} value={draft.ceilingHours} onChange={(event) => setDraft({ ...draft, ceilingHours: Number(event.target.value) })} /></label>
      <label className="field">Funded hours<input type="number" min={0} value={draft.fundedHours} onChange={(event) => setDraft({ ...draft, fundedHours: Number(event.target.value) })} /></label>
      <h3>Shift project</h3>
      <Nudge disabled={dirty} onShift={(days) => shiftProject(id, days)} />
      {dirty && <p className="muted">Save field edits before shifting.</p>}
      <div className="form-actions">
        <button
          type="button"
          className="primary"
          onClick={() => apply(updateProject(program, id, {
            name: draft.name,
            code: draft.code,
            summary: draft.summary,
            popStart: draft.popStart,
            popEnd: draft.popEnd,
            ceilingHours: draft.ceilingHours,
            fundedHours: draft.fundedHours,
            taskOrderId: draft.taskOrderId,
          }), true)}
        >
          Save project
        </button>
        <button type="button" onClick={() => openDialog({ type: 'add-task', projectId: id })}>Add task</button>
        <button type="button" onClick={() => openDialog({ type: 'save-preset', projectId: id })}>Save project as preset</button>
        <button
          type="button"
          onClick={() => apply(addDeliverable(program, id, {
            id: uid('del'),
            name: 'New deliverable',
            date: located.project.popEnd,
          }))}
        >
          Add deliverable
        </button>
        <button type="button" className="danger" onClick={() => { setSelection({ kind: 'project', id }); openDialog({ type: 'confirm-delete' }); }}>Delete</button>
      </div>
    </>
  );
}

function TaskForm({ program, id }: { program: Program; id: string }) {
  const located = findTask(program, id);
  const { apply, revision, shiftTasks, setSelection, openDialog, stageMove } = useStore();
  const [draft, setDraft] = useDraft(located?.task ?? null, `${id}:${revision}:${located?.task.start}:${located?.task.durationDays}`);
  if (!located || !draft) return <p>That task is gone.</p>;
  const assigned = draft.assignments.reduce((sum, assignment) => sum + Number(assignment.hours || 0), 0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(located.task);
  return (
    <>
      <h2>{located.task.name}</h2>
      <p className="muted">{located.project.name} · {located.taskOrder.number}</p>
      <label className="field">Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <CycleField name={draft.name} cycle={draft.cycle} onChange={(cycle) => setDraft({ ...draft, cycle })} />
      <label className="field">Labor category
        <select value={draft.laborCategoryId} onChange={(event) => setDraft({ ...draft, laborCategoryId: event.target.value })}>
          <option value="">Uncategorized</option>
          {program.laborCategories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
      </label>
      <label className="field">Start<input type="date" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label>
      <label className="field">Duration (calendar days)<input type="number" min={1} value={draft.durationDays} onChange={(event) => setDraft({ ...draft, durationDays: Number(event.target.value) })} /></label>
      <label className="field">Task hours<input type="number" min={0} value={draft.hours} onChange={(event) => setDraft({ ...draft, hours: Number(event.target.value) })} /></label>
      <AutoHoursControl
        start={draft.start}
        durationDays={draft.durationDays}
        name={draft.name}
        cycle={draft.cycle}
        onApply={(hours) => setDraft({ ...draft, hours })}
      />
      <h3>People</h3>
      {draft.assignments.map((assignment, index) => (
        <div key={`${assignment.personId}-${index}`} className="row-actions">
          <select
            aria-label="Person"
            value={assignment.personId}
            onChange={(event) => {
              const assignments = draft.assignments.map((item, itemIndex) => itemIndex === index ? { ...item, personId: event.target.value } : item);
              setDraft({ ...draft, assignments });
            }}
          >
            {program.people.map((person) => (
              <option key={person.id} value={person.id}>{person.name}</option>
            ))}
          </select>
          <input
            aria-label="Hours"
            type="number"
            min={0}
            value={assignment.hours}
            onChange={(event) => {
              const assignments = draft.assignments.map((item, itemIndex) => itemIndex === index ? { ...item, hours: Number(event.target.value) } : item);
              const hours = assignments.reduce((sum, item) => sum + Number(item.hours || 0), 0);
              setDraft({ ...draft, assignments, hours: Math.max(draft.hours, hours) });
            }}
          />
          <button type="button" onClick={() => setDraft({ ...draft, assignments: draft.assignments.filter((_, itemIndex) => itemIndex !== index) })}>Remove</button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => {
          const personId = program.people[0]?.id;
          if (!personId) return;
          setDraft({ ...draft, assignments: [...draft.assignments, { personId, hours: 8 }] });
        }}
      >
        Add person
      </button>
      <p className="muted">Assigned {formatHours(assigned)}h. Unassigned {formatHours(Math.max(0, draft.hours - assigned))}h still counts against the ceiling.</p>
      <h3>Dependencies</h3>
      {draft.dependencies.map((dep, index) => (
        <div key={`${dep.predecessorId}-${index}`} className="row-actions">
          <select
            aria-label="Predecessor"
            value={dep.predecessorId}
            onChange={(event) => setDraft({ ...draft, dependencies: draft.dependencies.map((item, itemIndex) => itemIndex === index ? { ...item, predecessorId: event.target.value } : item) })}
          >
            {program.taskOrders.map((taskOrder) => (
              <optgroup key={taskOrder.id} label={taskOrder.number}>
                {taskOrder.projects.flatMap((project) => project.tasks.filter((task) => task.id !== draft.id).map((task) => (
                  <option key={task.id} value={task.id}>{project.code} · {task.name}</option>
                )))}
              </optgroup>
            ))}
          </select>
          <select
            aria-label="Dependency type"
            value={dep.type}
            onChange={(event) => setDraft({ ...draft, dependencies: draft.dependencies.map((item, itemIndex) => itemIndex === index ? { ...item, type: event.target.value as DependencyType } : item) })}
          >
            {DEP_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
          <input
            aria-label="Lag days"
            type="number"
            value={dep.lagDays}
            onChange={(event) => setDraft({ ...draft, dependencies: draft.dependencies.map((item, itemIndex) => itemIndex === index ? { ...item, lagDays: Number(event.target.value) } : item) })}
          />
          <button type="button" onClick={() => setDraft({ ...draft, dependencies: draft.dependencies.filter((_, itemIndex) => itemIndex !== index) })}>Remove</button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => {
          const predecessor = program.taskOrders.flatMap((taskOrder) => taskOrder.projects.flatMap((project) => project.tasks)).find((task) => task.id !== draft.id);
          if (!predecessor) return;
          setDraft({ ...draft, dependencies: [...draft.dependencies, { predecessorId: predecessor.id, type: 'FS', lagDays: 0 }] });
        }}
      >
        Add dependency
      </button>
      <label className="field">Notes<textarea value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></label>
      <h3>Shift task</h3>
      <Nudge disabled={dirty} onShift={(days) => shiftTasks([id], days)} />
      <div className="form-actions">
        <button type="button" className="primary" onClick={() => {
          const notes = draft.notes?.trim() ? draft.notes : undefined;
          const delta = isIsoDate(draft.start) ? diffDays(located.task.start, draft.start) : 0;
          if (delta !== 0) {
            stageMove({ kind: 'task', id, delta, taskPatch: { ...draft, start: located.task.start, notes } });
            return;
          }
          apply(updateTask(program, id, { ...draft, notes }), true);
        }}>Save task</button>
        <button type="button" className="danger" onClick={() => { setSelection({ kind: 'task', id }); openDialog({ type: 'confirm-delete' }); }}>Delete</button>
      </div>
    </>
  );
}

function DeliverableForm({ program, id }: { program: Program; id: string }) {
  const located = findDeliverable(program, id);
  const { apply, revision, openDialog, setSelection, stageMove } = useStore();
  const [draft, setDraft] = useDraft(located?.deliverable ?? null, `${id}:${revision}:${located?.deliverable.date}`);
  if (!located || !draft) return <p>That deliverable is gone.</p>;
  return (
    <>
      <h2>{located.deliverable.name}</h2>
      <p className="muted">{located.project.name}. A linked deliverable moves when its task moves.</p>
      <label className="field">Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label className="field">Date<input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
      <label className="field">Linked task
        <select value={draft.linkedTaskId ?? ''} onChange={(event) => setDraft({ ...draft, linkedTaskId: event.target.value || undefined })}>
          <option value="">Not linked</option>
          {located.project.tasks.map((task) => (
            <option key={task.id} value={task.id}>{task.name}</option>
          ))}
        </select>
      </label>
      <div className="form-actions">
        <button type="button" className="primary" onClick={() => {
          const delta = isIsoDate(draft.date) ? diffDays(located.deliverable.date, draft.date) : 0;
          if (delta !== 0) {
            stageMove({ kind: 'deliverable', id, delta, deliverablePatch: { ...draft, date: located.deliverable.date } });
            return;
          }
          apply(updateDeliverable(program, id, draft), true);
        }}>Save deliverable</button>
        <button type="button" className="danger" onClick={() => { setSelection({ kind: 'deliverable', id }); openDialog({ type: 'confirm-delete' }); }}>Delete</button>
      </div>
    </>
  );
}

function PersonForm({ program, id }: { program: Program; id: string }) {
  const person = findPerson(program, id);
  const { apply, revision, openDialog, setSelection } = useStore();
  const [draft, setDraft] = useDraft(person, `${id}:${revision}:${person?.name}`);
  if (!person || !draft) return <p>That person is gone.</p>;
  return (
    <>
      <h2>{person.name}</h2>
      <p className="muted">{categoryName(program, person.laborCategoryId)}</p>
      <label className="field">Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label className="field">Labor category
        <select value={draft.laborCategoryId} onChange={(event) => setDraft({ ...draft, laborCategoryId: event.target.value })}>
          {program.laborCategories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
      </label>
      <label className="field">Fully burdened rate ($/h)<input type="number" min={0} value={draft.hourlyRate ?? 0} onChange={(event) => setDraft({ ...draft, hourlyRate: Number(event.target.value) })} /></label>
      <label className="field">Capacity hours per day
        <input
          type="number"
          min={0.5}
          step={0.5}
          value={draft.dailyCapacityHours ?? dailyCapacityHours(draft)}
          onChange={(event) => {
            const dailyCapacityHoursValue = Number(event.target.value);
            setDraft({ ...draft, dailyCapacityHours: dailyCapacityHoursValue, weeklyCapacityHours: weeklyCapacityFromDaily(dailyCapacityHoursValue) });
          }}
        />
      </label>
      <label className="field">Notes
        <span className="muted">Availability, travel limits, skills. Plain text.</span>
        <textarea value={draft.notes ?? ''} placeholder="No travel in March. Flight-test lead." onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
      </label>
      <div className="form-actions">
        <button type="button" className="primary" onClick={() => apply(updatePerson(program, id, { ...draft, notes: draft.notes?.trim() ? draft.notes : undefined }), true)}>Save person</button>
        <button type="button" className="danger" onClick={() => { setSelection({ kind: 'person', id }); openDialog({ type: 'confirm-delete' }); }}>Remove person</button>
      </div>
    </>
  );
}

function TemplateForm({ program, id }: { program: Program; id: string }) {
  const template = program.templates.find((item) => item.id === id) ?? null;
  const { apply, revision, openDialog, setSelection } = useStore();
  const [draft, setDraft] = useDraft(template, `${id}:${revision}:${template?.name}`);
  if (!template || !draft) return <p>That template is gone.</p>;
  function updateStep(index: number, patch: Partial<TemplateStep>) {
    setDraft({ ...draft!, steps: draft!.steps.map((step, stepIndex) => stepIndex === index ? { ...step, ...patch } : step) });
  }
  return (
    <>
      <h2>{template.name}</h2>
      <label className="field">Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label className="field">Summary<textarea value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} /></label>
      <h3>Steps</h3>
      {draft.steps.map((step, index) => (
        <fieldset key={step.key} className="field">
          <legend>{step.name}</legend>
          <label className="field">Name<input value={step.name} onChange={(event) => updateStep(index, { name: event.target.value })} /></label>
          <label className="field">Duration<input type="number" min={1} value={step.durationDays} onChange={(event) => updateStep(index, { durationDays: Number(event.target.value) })} /></label>
          <label className="field">Hours<input type="number" min={0} value={step.hours} onChange={(event) => updateStep(index, { hours: Number(event.target.value) })} /></label>
          <label className="field">Labor category
            <select value={step.laborCategoryId} onChange={(event) => updateStep(index, { laborCategoryId: event.target.value })}>
              {program.laborCategories.map((category) => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </select>
          </label>
          <label className="field">Depends on
            <select
              value={step.dependsOn[0]?.stepKey ?? ''}
              onChange={(event) => updateStep(index, { dependsOn: event.target.value ? [{ stepKey: event.target.value, type: 'FS', lagDays: 0 }] : [] })}
            >
              <option value="">Nothing</option>
              {draft.steps.filter((item) => item.key !== step.key).map((item) => (
                <option key={item.key} value={item.key}>{item.name}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => setDraft({ ...draft, steps: draft.steps.filter((item) => item.key !== step.key) })}>Remove step</button>
        </fieldset>
      ))}
      <button
        type="button"
        onClick={() => setDraft({
          ...draft,
          steps: [...draft.steps, {
            key: uid('step'),
            name: 'New step',
            durationDays: 5,
            hours: 40,
            laborCategoryId: program.laborCategories[0]?.id ?? '',
            dependsOn: draft.steps.length ? [{ stepKey: draft.steps[draft.steps.length - 1]!.key, type: 'FS', lagDays: 0 }] : [],
          }],
        })}
      >
        Add step
      </button>
      <div className="form-actions">
        <button type="button" className="primary" onClick={() => apply(updateTemplate(program, id, draft), true)}>Save template</button>
        <button type="button" className="danger" onClick={() => { setSelection({ kind: 'template', id }); openDialog({ type: 'confirm-delete' }); }}>Delete</button>
      </div>
    </>
  );
}

function Nudge({ onShift, disabled }: { onShift: (days: number) => void; disabled?: boolean }) {
  return (
    <div className="nudge" role="group" aria-label="Shift by days">
      {[-14, -7, 7, 14, 21].map((days) => (
        <button key={days} type="button" data-testid={`nudge-${days}`} disabled={disabled} onClick={() => onShift(days)}>
          {days > 0 ? `+${days}` : days}d
        </button>
      ))}
    </div>
  );
}

export function deleteSelection(program: Program, selection: { kind: string; id: string }) {
  switch (selection.kind) {
    case 'task-order':
      return deleteTaskOrder(program, selection.id);
    case 'project':
      return deleteProject(program, selection.id);
    case 'task':
      return deleteTask(program, selection.id);
    case 'deliverable':
      return deleteDeliverable(program, selection.id);
    case 'person':
      return deletePerson(program, selection.id);
    case 'template':
      return deleteTemplate(program, selection.id);
    default:
      return null;
  }
}
