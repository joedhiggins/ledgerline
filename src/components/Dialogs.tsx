import { useEffect, useRef, useState, type ReactNode } from 'react';
import { todayIso } from '../logic/dates';
import { suggestCode, uid } from '../logic/format';
import { addPerson, addProject, addTask, addTaskOrder } from '../logic/mutate';
import type { TaskCycle } from '../types';
import { useStore } from '../store';
import { AutoHoursControl, CycleField } from './AutoHours';
import { deleteSelection } from './Inspector';

export function Dialogs() {
  const { dialog, closeDialog, program } = useStore();
  if (dialog.type === 'none') return null;
  return (
    <>
      {dialog.type === 'message' && (
        <Modal title={dialog.title} onClose={closeDialog}>
          <p>{dialog.message}</p>
          <div className="dialog-actions">
            <button type="button" className="primary" onClick={closeDialog}>Close</button>
          </div>
        </Modal>
      )}
      {dialog.type === 'confirm-clear' && <ConfirmClear />}
      {dialog.type === 'confirm-load-sample' && <ConfirmSample />}
      {dialog.type === 'confirm-delete' && program && <ConfirmDelete />}
      {dialog.type === 'add-task-order' && program && <AddTaskOrder />}
      {dialog.type === 'add-person' && program && <AddPerson />}
      {dialog.type === 'add-project' && program && <AddProject taskOrderId={dialog.taskOrderId} />}
      {dialog.type === 'add-task' && program && <AddTask projectId={dialog.projectId} />}
    </>
  );
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || el.open) return;
    el.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="modal-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <h2 id="modal-title">{title}</h2>
      {children}
    </dialog>
  );
}

function ConfirmClear() {
  const { closeDialog, clearLocal } = useStore();
  return (
    <Modal title="Clear local data" onClose={closeDialog}>
      <p>This removes the plan from this browser. Files you already exported are not affected.</p>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button type="button" className="danger" onClick={clearLocal}>Clear local data</button>
      </div>
    </Modal>
  );
}

function ConfirmSample() {
  const { closeDialog, loadSample } = useStore();
  return (
    <Modal title="Load sample data" onClose={closeDialog}>
      <p>Replace the plan in this browser with the fictional Sentinel Mesa sample? Export first if you want to keep the current plan.</p>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button type="button" className="primary" onClick={loadSample}>Load sample</button>
      </div>
    </Modal>
  );
}

function ConfirmDelete() {
  const { closeDialog, program, selection, apply, setSelection } = useStore();
  if (!program || !selection) return null;
  return (
    <Modal title="Delete" onClose={closeDialog}>
      <p>Delete this {selection.kind.replace('-', ' ')}? You can undo it.</p>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="danger"
          onClick={() => {
            const mutation = deleteSelection(program, selection);
            if (mutation?.action) apply(mutation);
            setSelection(null);
            closeDialog();
          }}
        >
          Delete
        </button>
      </div>
    </Modal>
  );
}

function AddTaskOrder() {
  const { program, closeDialog, apply, setSelection } = useStore();
  const [number, setNumber] = useState('TO-3001');
  const [title, setTitle] = useState('New task order');
  const [pws, setPws] = useState('PWS-00 Draft performance work statement');
  const [popStart, setPopStart] = useState(todayIso());
  const [popEnd, setPopEnd] = useState(todayIso());
  const [ceilingHours, setCeilingHours] = useState(400);
  const [fundedHours, setFundedHours] = useState(400);
  if (!program) return null;
  return (
    <Modal title="Add task order" onClose={closeDialog}>
      <label className="field">Number<input value={number} onChange={(event) => setNumber(event.target.value)} /></label>
      <label className="field">Title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="field">PWS<input value={pws} onChange={(event) => setPws(event.target.value)} /></label>
      <label className="field">PoP start<input type="date" value={popStart} onChange={(event) => setPopStart(event.target.value)} /></label>
      <label className="field">PoP end<input type="date" value={popEnd} onChange={(event) => setPopEnd(event.target.value)} /></label>
      <label className="field">Ceiling hours<input type="number" min={0} value={ceilingHours} onChange={(event) => setCeilingHours(Number(event.target.value))} /></label>
      <label className="field">Funded hours<input type="number" min={0} value={fundedHours} onChange={(event) => setFundedHours(Number(event.target.value))} /></label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (!number.trim() || !title.trim() || popEnd < popStart) return;
            const id = uid('to');
            apply(addTaskOrder(program, { id, number: number.trim(), title: title.trim(), pws: pws.trim() || 'PWS', popStart, popEnd, ceilingHours, fundedHours }));
            setSelection({ kind: 'task-order', id });
            closeDialog();
          }}
        >
          Add task order
        </button>
      </div>
    </Modal>
  );
}

function AddPerson() {
  const { program, closeDialog, apply, setSelection } = useStore();
  const [name, setName] = useState('A. Sample');
  const [laborCategoryId, setLaborCategoryId] = useState(program?.laborCategories[0]?.id ?? '');
  const [weeklyCapacityHours, setWeeklyCapacityHours] = useState(40);
  if (!program) return null;
  return (
    <Modal title="Add person" onClose={closeDialog}>
      <label className="field">Name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="field">Labor category
        <select value={laborCategoryId} onChange={(event) => setLaborCategoryId(event.target.value)}>
          {program.laborCategories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
      </label>
      <label className="field">Weekly capacity<input type="number" min={1} value={weeklyCapacityHours} onChange={(event) => setWeeklyCapacityHours(Number(event.target.value))} /></label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (!name.trim() || !laborCategoryId) return;
            const id = uid('person');
            apply(addPerson(program, { id, name: name.trim(), laborCategoryId, weeklyCapacityHours: Math.max(1, weeklyCapacityHours) }));
            setSelection({ kind: 'person', id });
            closeDialog();
          }}
        >
          Add person
        </button>
      </div>
    </Modal>
  );
}

function AddProject({ taskOrderId }: { taskOrderId?: string }) {
  const { program, closeDialog, apply, setSelection, setView } = useStore();
  const initialOrder = taskOrderId || program?.taskOrders[0]?.id || '';
  const order = program?.taskOrders.find((item) => item.id === initialOrder) ?? program?.taskOrders[0];
  const [chosenOrder, setChosenOrder] = useState(order?.id ?? '');
  const [name, setName] = useState('Project Dry Wash');
  const [code, setCode] = useState('DW');
  const [summary, setSummary] = useState('');
  const [popStart, setPopStart] = useState(order?.popStart ?? todayIso());
  const [popEnd, setPopEnd] = useState(order?.popEnd ?? todayIso());
  const [ceilingHours, setCeilingHours] = useState(400);
  const [fundedHours, setFundedHours] = useState(320);
  const [start, setStart] = useState(order?.popStart ?? todayIso());
  const [templateId, setTemplateId] = useState(program?.templates[0]?.id ?? '');
  if (!program) return null;
  if (program.taskOrders.length === 0) {
    return (
      <Modal title="Add project" onClose={closeDialog}>
        <p>Add a task order first. Projects live inside a task order.</p>
        <div className="dialog-actions">
          <button type="button" className="primary" onClick={closeDialog}>Close</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Add project" onClose={closeDialog}>
      <label className="field">Task order
        <select
          value={chosenOrder}
          onChange={(event) => {
            setChosenOrder(event.target.value);
            const next = program.taskOrders.find((item) => item.id === event.target.value);
            if (next) {
              setPopStart(next.popStart);
              setPopEnd(next.popEnd);
              setStart(next.popStart);
            }
          }}
        >
          {program.taskOrders.map((item) => (
            <option key={item.id} value={item.id}>{item.number} · {item.title}</option>
          ))}
        </select>
      </label>
      <label className="field">Name
        <input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setCode(suggestCode(event.target.value));
          }}
        />
      </label>
      <label className="field">Code<input value={code} onChange={(event) => setCode(event.target.value)} /></label>
      <label className="field">Summary<input value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
      <label className="field">Start of first task<input type="date" value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <label className="field">PoP start<input type="date" value={popStart} onChange={(event) => setPopStart(event.target.value)} /></label>
      <label className="field">PoP end<input type="date" value={popEnd} onChange={(event) => setPopEnd(event.target.value)} /></label>
      <label className="field">Ceiling hours<input type="number" min={0} value={ceilingHours} onChange={(event) => setCeilingHours(Number(event.target.value))} /></label>
      <label className="field">Funded hours<input type="number" min={0} value={fundedHours} onChange={(event) => setFundedHours(Number(event.target.value))} /></label>
      <label className="field">Template
        <select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
          <option value="">Blank project</option>
          {program.templates.map((template) => (
            <option key={template.id} value={template.id}>{template.name}</option>
          ))}
        </select>
      </label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (!name.trim() || !chosenOrder || popEnd < popStart) return;
            const existing = new Set(program.taskOrders.flatMap((item) => item.projects.map((project) => project.id)));
            const mutation = addProject(program, {
              taskOrderId: chosenOrder,
              name: name.trim(),
              code: code.trim() || suggestCode(name),
              summary: summary.trim(),
              popStart,
              popEnd,
              ceilingHours,
              fundedHours,
              start,
              ...(templateId ? { templateId } : {}),
            });
            apply(mutation);
            const created = mutation.program.taskOrders.flatMap((item) => item.projects).find((project) => !existing.has(project.id));
            if (created) setSelection({ kind: 'project', id: created.id });
            setView('gantt');
            closeDialog();
          }}
        >
          Create project
        </button>
      </div>
    </Modal>
  );
}

function AddTask({ projectId }: { projectId: string }) {
  const { program, closeDialog, apply, setSelection } = useStore();
  const project = program?.taskOrders.flatMap((item) => item.projects).find((item) => item.id === projectId);
  const [name, setName] = useState('One-off task');
  const [start, setStart] = useState(project?.popStart ?? todayIso());
  const [durationDays, setDurationDays] = useState(5);
  const [hours, setHours] = useState(40);
  const [cycle, setCycle] = useState<TaskCycle | undefined>(undefined);
  const [laborCategoryId, setLaborCategoryId] = useState(program?.laborCategories[0]?.id ?? '');
  const [personId, setPersonId] = useState('');
  if (!program || !project) return null;
  return (
    <Modal title="Add task" onClose={closeDialog}>
      <p className="muted">{project.name}</p>
      <label className="field">Name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
      <CycleField name={name} cycle={cycle} onChange={setCycle} />
      <label className="field">Start<input type="date" value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <label className="field">Duration (calendar days)<input type="number" min={1} value={durationDays} onChange={(event) => setDurationDays(Number(event.target.value))} /></label>
      <label className="field">Hours<input type="number" min={0} value={hours} onChange={(event) => setHours(Number(event.target.value))} /></label>
      <AutoHoursControl start={start} durationDays={durationDays} name={name} cycle={cycle} onApply={setHours} />
      <label className="field">Labor category
        <select value={laborCategoryId} onChange={(event) => setLaborCategoryId(event.target.value)}>
          <option value="">Uncategorized</option>
          {program.laborCategories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
      </label>
      <label className="field">Assign to
        <select value={personId} onChange={(event) => setPersonId(event.target.value)}>
          <option value="">Leave unassigned</option>
          {program.people.map((person) => (
            <option key={person.id} value={person.id}>{person.name}</option>
          ))}
        </select>
      </label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (!name.trim()) return;
            const id = uid('task');
            apply(addTask(program, projectId, {
              id,
              name: name.trim(),
              laborCategoryId,
              start,
              durationDays: Math.max(1, durationDays),
              hours: Math.max(0, hours),
              assignments: personId ? [{ personId, hours: Math.max(0, hours) }] : [],
              dependencies: [],
              ...(cycle ? { cycle } : {}),
            }));
            setSelection({ kind: 'task', id });
            closeDialog();
          }}
        >
          Add task
        </button>
      </div>
    </Modal>
  );
}
