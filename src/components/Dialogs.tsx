import { downloadText } from '../logic/download';
import { logDiagnostic } from '../diagnostics';
import { SavedVersions, storageError } from './SavedVersions';
import { loadSnapshots, saveSnapshots } from '../storage';
import { mergeSnapshots } from '../logic/snapshots';
import { autoHours, resolveCycle } from '../logic/cycle';
import { SCHEMA_VERSION } from '../types';
import { validateProgram } from '../logic/validate';
import { DiagnosticsPanel } from './Diagnostics';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { todayIso } from '../logic/dates';
import { slugFile, suggestCode, uid } from '../logic/format';
import { mergePeopleCsv, parsePeopleCsv, previewPeopleMerge } from '../logic/people-csv';
import { weeklyCapacityFromDaily } from '../logic/people';
import { presetFromProject, projectFromPreset, renamePreset, deletePreset, savePreset } from '../logic/presets';
import { addPerson, addProject, addTask, addTaskOrder, insertProject, replaceProgramFields } from '../logic/mutate';
import type { TaskCycle } from '../types';
import { buildInfo } from '../build-info';
import { useStore } from '../store';
import { AutoHoursControl, CycleField } from './AutoHours';
import { deleteSelection } from './Inspector';

export function useNewPlan() {
  const { replaceProgram, setView } = useStore();
  return () => {
    replaceProgram(validateProgram({
      schemaVersion: SCHEMA_VERSION, id: uid('program'), name: 'Untitled program',
      laborCategories: [{ id: uid('category'), name: 'General', color: '#1a6b66' }],
      people: [], templates: [], taskOrders: [],
    }), 'Created a new plan.');
    setView('plan');
  };
}

export function Dialogs() {
  const newPlan = useNewPlan();
  const { dialog, closeDialog, program } = useStore();
  if (dialog.type === 'none') return null;
  return (
    <>
      {dialog.type === 'confirm-new-plan' && (
        <Modal title="New plan" onClose={closeDialog}>
          <p>A new plan replaces the current plan and its drafts in this browser. Export the current plan first to keep a file.</p>
          <div className="dialog-actions">
            <button onClick={closeDialog}>Cancel</button>
            <button className="danger" onClick={newPlan}>New plan</button>
          </div>
        </Modal>
      )}
      {dialog.type === 'diagnostics' && (
        <Modal title="Diagnostics" onClose={closeDialog}><DiagnosticsPanel onClose={closeDialog} /></Modal>
      )}
      {dialog.type === 'storage' && (
        <Modal title="Browser storage" onClose={closeDialog}>
          <p>This app saves the plan only in this browser’s local storage when available. Nothing is uploaded.</p>
          {buildInfo.offline ? (
            <p>The assistant is off until you open it. When you use a model, it sends your request and the plan details it reads only to the local server on this computer, which forwards them to the configured model. The mock model sends nothing.</p>
          ) : (
            <p>Network connections are blocked on this site. The assistant is off until you open it, and it only runs the mock model here, which is scripted on this page and sends nothing.</p>
          )}
          <p>Use Program → Export plan (JSON) to keep a file. Clear local data removes the browser copy and its drafts.</p>
          <button onClick={closeDialog}>Close</button>
        </Modal>
      )}
      {dialog.type === 'shortcuts' && (
        <Modal title="Keyboard shortcuts" onClose={closeDialog}>
          <p>Ctrl/Cmd+Z undoes an edit. Ctrl/Cmd+Shift+Z redoes it.</p>
          <p>? opens keyboard shortcuts. Escape closes the current menu, popover or dialog.</p>
          <p>Focus a divider and use arrow keys to move it 16 pixels or Shift+Arrow to move it 64 pixels.
            Home and End set the minimum and maximum. Double-click restores the default size.</p>
          <button onClick={closeDialog}>Close</button>
        </Modal>
      )}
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
      {dialog.type === 'versions' && <Modal title="Saved versions" onClose={closeDialog}><SavedVersions /></Modal>}
      {dialog.type === 'export-plan' && <ExportPlan />}
      {dialog.type === 'confirm-import' && <ConfirmImport />}
      {dialog.type === 'confirm-delete' && program && <ConfirmDelete />}
      {dialog.type === 'add-task-order' && program && <AddTaskOrder />}
      {dialog.type === 'add-person' && program && <AddPerson />}
      {dialog.type === 'add-project' && program && <AddProject taskOrderId={dialog.taskOrderId} />}
      {dialog.type === 'add-task' && program && <AddTask projectId={dialog.projectId} />}
      {dialog.type === 'save-preset' && program && <SavePreset projectId={dialog.projectId} />}
      {dialog.type === 'project-from-preset' && program && <ProjectFromPreset />}
      {dialog.type === 'rename-preset' && program && <RenamePreset presetId={dialog.presetId} />}
      {dialog.type === 'import-people' && program && <ImportPeople />}
    </>
  );
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const [dirty, setDirty] = useState(false);
  const [warn, setWarn] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.open) return;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="modal-title"
      onChangeCapture={() => { setDirty(true); setWarn(false); }}
      onCancel={event => {
        event.preventDefault();
        if (dirty && !warn) setWarn(true);
        else onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <h2 id="modal-title">{title}</h2>
      {warn && <p role="alert" className="bad unsaved">Unsaved input. Press Escape again or Cancel to discard.</p>}
      {children}
    </dialog>
  );
}

function ConfirmClear() {
  const { closeDialog, clearLocal } = useStore();
  return (
    <Modal title="Clear local data" onClose={closeDialog}>
      <p>This removes the plan and all saved versions for all plans from this browser. Files you already exported are not affected.</p>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button type="button" className="danger" onClick={clearLocal}>Clear local data</button>
      </div>
    </Modal>
  );
}

function ExportPlan() {
  const { dialog, planFile, closeDialog } = useStore();
  const [include, setInclude] = useState(false);
  const [error, setError] = useState('');
  if (dialog.type !== 'export-plan' || !planFile) return null;
  return <Modal title="Export plan (JSON)" onClose={closeDialog}>
    <label><input type="checkbox" data-testid="include-snapshots" checked={include} onChange={event => setInclude(event.target.checked)} /> Include saved versions</label>
    {error && <p role="alert">{error}</p>}
    <div className="dialog-actions">
      <button onClick={closeDialog}>Cancel</button>
      <button className="primary" onClick={() => {
        try {
          const snapshots = include ? loadSnapshots(planFile.planId!) : undefined;
          const filename = `ledgerline-${slugFile(planFile.name)}.json`;
          const contents = JSON.stringify({ ...planFile, snapshots }, null, include ? undefined : 2);
          downloadText(filename, `${contents}\n`, 'application/json');
          logDiagnostic(`Exported JSON as ${filename}.`, 'info');
          closeDialog();
        } catch {
          logDiagnostic('Could not export plan.', 'error');
          setError(include ? storageError : 'Could not download the plan.');
        }
      }}>Export plan</button>
    </div>
  </Modal>;
}

function ConfirmImport() {
  const [include, setInclude] = useState(false);
  const [error, setError] = useState('');
  const { dialog, closeDialog, replaceProgram } = useStore();
  if (dialog.type !== 'confirm-import') return null;
  return (
    <Modal title={dialog.historyOnly ? 'Import history' : 'Open plan'} onClose={closeDialog}>
      {!dialog.historyOnly && <p>
        Opening {dialog.filename} replaces the plan stored in this browser, including any drafts.
        The file is read on this computer and is not uploaded.
      </p>}
      {dialog.snapshots && <label><input type="checkbox" data-testid="import-snapshots" checked={include} onChange={event => setInclude(event.target.checked)} /> Merge {dialog.snapshots.length} saved versions into {dialog.program.name}</label>}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          data-testid="confirm-import"
          disabled={dialog.historyOnly && !include}
          onClick={() => {
            if (include && dialog.snapshots) {
              const id = dialog.program.planId!;
              try {
                saveSnapshots(id, mergeSnapshots(loadSnapshots(id), dialog.snapshots));
              } catch {
                setError(storageError);
                return;
              }
            }
            if (dialog.historyOnly) closeDialog();
            else replaceProgram(dialog.program, `Loaded ${dialog.filename}. Stored only in this browser.`);
          }}
        >
          {dialog.historyOnly ? 'Import history' : 'Open plan'}
        </button>
      </div>
    </Modal>
  );
}

function ConfirmSample() {
  const { closeDialog, loadSample, drafts } = useStore();
  return (
    <Modal title="Load sample data" onClose={closeDialog}>
      <p>
        Replace the plan in this browser with the fictional Sentinel Mesa sample
        {drafts.length > 0 ? ', including any drafts' : ''}? Export first if you want to keep the current plan.
      </p>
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
  const [dailyCapacityHours, setDailyCapacityHours] = useState(8);
  const [hourlyRate, setHourlyRate] = useState(0);
  const [notes, setNotes] = useState('');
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
      <label className="field">Capacity hours per day<input type="number" min={0.5} step={0.5} value={dailyCapacityHours} onChange={(event) => setDailyCapacityHours(Number(event.target.value))} /></label>
      <label className="field">Fully burdened rate ($/h)<input type="number" min={0} value={hourlyRate} onChange={(event) => setHourlyRate(Number(event.target.value))} /></label>
      <label className="field">Notes
        <span className="muted">Availability, travel limits, skills. Plain text.</span>
        <textarea value={notes} placeholder="No travel in March." onChange={(event) => setNotes(event.target.value)} />
      </label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (!name.trim() || !laborCategoryId) return;
            const id = uid('person');
            apply(addPerson(program, {
              id,
              name: name.trim(),
              laborCategoryId,
              dailyCapacityHours: Math.max(0.5, dailyCapacityHours),
              weeklyCapacityHours: weeklyCapacityFromDaily(Math.max(0.5, dailyCapacityHours)),
              hourlyRate: Math.max(0, hourlyRate),
              ...(notes.trim() ? { notes: notes.trim() } : {}),
            }));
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
  const [explicitHours, setHours] = useState<number>();
  const [cycle, setCycle] = useState<TaskCycle | undefined>(undefined);
  const hours = explicitHours ?? autoHours(start, durationDays, resolveCycle({ name, cycle })).hours;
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

function SavePreset({ projectId }: { projectId: string }) {
  const { program, closeDialog, apply } = useStore();
  const project = program?.taskOrders.flatMap((item) => item.projects).find((item) => item.id === projectId);
  const [name, setName] = useState(project ? `${project.name} preset` : 'Preset');
  if (!program || !project) return null;
  return (
    <Modal title="Save project as preset" onClose={closeDialog}>
      <p className="muted">Tasks, durations, offsets from the project start, cycles, dependencies, and deliverables are stored. People assignments are not.</p>
      <label className="field">Preset name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            apply(replaceProgramFields(program, savePreset(program, presetFromProject(project, name)), `Saved preset ${name.trim() || project.name}`));
            closeDialog();
          }}
        >
          Save preset
        </button>
      </div>
    </Modal>
  );
}

function ProjectFromPreset() {
  const { program, closeDialog, apply, setSelection, setView } = useStore();
  const presets = program?.presets ?? [];
  const [presetId, setPresetId] = useState(presets[0]?.id ?? '');
  const [taskOrderId, setTaskOrderId] = useState(program?.taskOrders[0]?.id ?? '');
  const [name, setName] = useState('Harrow sensor eval');
  const [start, setStart] = useState(program?.taskOrders[0]?.popStart ?? todayIso());
  if (!program) return null;
  return (
    <Modal title="New project from preset" onClose={closeDialog}>
      {presets.length === 0 ? <p>Save a project as a preset first.</p> : null}
      <label className="field">Preset
        <select value={presetId} onChange={(event) => setPresetId(event.target.value)}>
          {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
        </select>
      </label>
      <label className="field">Task order
        <select value={taskOrderId} onChange={(event) => setTaskOrderId(event.target.value)}>
          {program.taskOrders.map((taskOrder) => <option key={taskOrder.id} value={taskOrder.id}>{taskOrder.number}</option>)}
        </select>
      </label>
      <label className="field">Name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="field">Start<input type="date" value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          disabled={!presetId || !taskOrderId || !name.trim()}
          onClick={() => {
            const preset = presets.find((item) => item.id === presetId);
            if (!preset) return;
            const project = projectFromPreset(preset, { name, code: suggestCode(name), start });
            apply(insertProject(program, taskOrderId, project));
            setSelection({ kind: 'project', id: project.id });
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

function RenamePreset({ presetId }: { presetId: string }) {
  const { program, closeDialog, apply } = useStore();
  const preset = program?.presets?.find((item) => item.id === presetId);
  const [name, setName] = useState(preset?.name ?? '');
  if (!program || !preset) return null;
  return (
    <Modal title="Rename preset" onClose={closeDialog}>
      <label className="field">Name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button type="button" className="danger" onClick={() => { apply(replaceProgramFields(program, deletePreset(program, presetId), `Deleted preset ${preset.name}`)); closeDialog(); }}>Delete</button>
        <button type="button" className="primary" onClick={() => { apply(replaceProgramFields(program, renamePreset(program, presetId, name), `Renamed preset to ${name.trim()}`)); closeDialog(); }}>Rename</button>
      </div>
    </Modal>
  );
}

function ImportPeople() {
  const { program, closeDialog, apply } = useStore();
  const [text, setText] = useState('name,labor_category,rate,capacity_hours,notes\nA. Sample,Planner,90,8,No travel in March');
  const parsed = parsePeopleCsv(text);
  const preview = program && parsed.errors.length === 0 ? previewPeopleMerge(program, parsed.rows) : [];
  if (!program) return null;
  return (
    <Modal title="Import people CSV" onClose={closeDialog}>
      <p className="muted">Columns: name, labor_category, rate, capacity_hours. Optional notes column. Notes update only when that column is present and the cell is not empty. rate is the fully burdened rate ($/h); burdened_rate is accepted as well. Matching names are updated. Nothing is removed.</p>
      <label className="field">CSV<textarea value={text} onChange={(event) => setText(event.target.value)} rows={6} /></label>
      {parsed.errors.length > 0 ? <ul>{parsed.errors.map((error) => <li key={error}>{error}</li>)}</ul> : (
        <ul>
          {preview.map((row) => (
            <li key={`${row.action}-${row.name}`}>
              {row.action === 'add' ? 'Add' : 'Update'} {row.name} · {row.laborCategory} · Fully burdened rate ($/h) {row.rate} · {row.capacityHours}h/day
              {row.notesUpdate ? ` · notes: ${row.notesUpdate}` : ''}
            </li>
          ))}
        </ul>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={closeDialog}>Cancel</button>
        <button
          type="button"
          className="primary"
          disabled={parsed.errors.length > 0 || parsed.rows.length === 0}
          onClick={() => {
            apply(replaceProgramFields(program, mergePeopleCsv(program, parsed.rows), `Imported ${parsed.rows.length} people`));
            closeDialog();
          }}
        >
          Import people CSV
        </button>
      </div>
    </Modal>
  );
}
