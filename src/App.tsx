import { parseSnapshots } from './logic/snapshots';
import { ViewBody } from './components/Zoom';
import { LayoutProvider, useLayout } from './components/LayoutContext';
import { DEFAULT_LAYOUT } from './logic/layout';
import { Splitter } from './components/Splitter';
import { Menu } from './components/Menu';
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { AiPanel } from './components/AiPanel';
import { Issues } from './components/Issues';
import { DiagnosticsPanel } from './components/Diagnostics';
import { DraftBar, CompareFileInput } from './components/DraftBar';
import { Dialogs, useNewPlan } from './components/Dialogs';
import { Gantt } from './components/Gantt';
import { HoursView } from './components/HoursView';
import { ImpactPanel } from './components/ImpactPanel';
import { Inspector } from './components/Inspector';
import { FundsView } from './components/FundsView';
import { PeopleBoard } from './components/PeopleBoard';
import { PlanEditor } from './components/PlanEditor';
import { peopleLoadCsv } from './logic/csv';
import { logDiagnostic, statusLevel } from './diagnostics';
import { downloadText, readJsonFile } from './logic/download';
import { slugFile } from './logic/format';
import { overAllocatedPeople } from './logic/load';
import { isSampleProgram } from './sample';
import { StoreProvider, useStore, type ViewId } from './store';
import { plannedHours } from './logic/tree';
import { validatePlanFile } from './logic/validate';
import './styles.css';

class DiagnosticsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    const message = error instanceof Error ? error.message : 'Unknown render error';
    logDiagnostic(`Render error: ${message}`, 'error');
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="boot">
          <p>Ledgerline hit an error while drawing the board. Open diagnostics to copy the details.</p>
          <DiagnosticsPanel />
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <DiagnosticsBoundary>
      <StoreProvider>
        <LayoutProvider><Shell /></LayoutProvider>
      </StoreProvider>
    </DiagnosticsBoundary>
  );
}

function Shell() {
  const store = useStore();
  const { layout, update, mode, setMode } = useLayout();
  const newPlan = useNewPlan();
  const disabled = !store.program;
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [assistant, setAssistant] = useState<'off' | 'hidden' | 'open'>('off');
  const focused = mode === 'focus';
  const aiOpen = assistant === 'open' && !focused;
  useEffect(() => {
    setMode('normal');
  }, [store.view, store.planFile?.planId]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.repeat || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') setMode('normal');
      if (store.program && store.view === 'gantt' && mode !== 'expanded' && event.key.toLowerCase() === 'f'
        && !event.ctrlKey && !event.metaKey && !event.altKey && !(event.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) {
        event.preventDefault();
        setMode(focused ? 'normal' : 'focus');
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [mode, store.view, store.program]);

  useEffect(() => {
    if (store.program) document.title = `${store.program.name} — Ledgerline`;
    else document.title = 'Ledgerline — contract planning board';
  }, [store.program]);

  useEffect(() => {
    if (!store.status) return;
    logDiagnostic(store.status, statusLevel(store.status));
    const timer = window.setTimeout(() => store.clearStatus(), 3200);
    return () => window.clearTimeout(timer);
  }, [store.status, store.clearStatus]);

  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;

  useEffect(() => {
    function onDragOver(event: DragEvent) {
      if (![...(event.dataTransfer?.items ?? [])].some((item) => item.kind === 'file')) return;
      event.preventDefault();
      setDragging(true);
    }
    function onDrop(event: DragEvent) {
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      event.preventDefault();
      setDragging(false);
      void openFileRef.current(file);
    }
    function onDragEnd() {
      setDragging(false);
    }
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', onDragEnd);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', onDragEnd);
    };
  }, []);

  async function openFile(file: File) {
    try {
      const raw = await readJsonFile(file);
      const snapshots = raw && typeof raw === 'object' && 'snapshots' in raw ? parseSnapshots(raw.snapshots) : undefined;
      const historyOnly = !!snapshots && Object.keys(raw as object).length === 1;
      const parsed = historyOnly ? store.planFile : validatePlanFile(raw);
      if (!parsed) throw new Error('Open a plan before importing history.');
      const message = `Loaded ${file.name}. Stored only in this browser.`;
      if (snapshots || (store.planFile?.drafts?.length ?? 0) > 0) {
        store.openDialog({ type: 'confirm-import', program: parsed, filename: file.name, snapshots, historyOnly });
        return;
      }
      store.replaceProgram(parsed, message);
    } catch (error) {
      const message = error instanceof Error ? `Import failed. ${error.message}` : 'Import failed. The file is not a Ledgerline plan.';
      logDiagnostic(message, 'error');
      store.openDialog({
        type: 'message',
        title: 'Could not open that file',
        message,
      });
    }
  }

  function requestSample() {
    if (store.program) store.openDialog({ type: 'confirm-load-sample' });
    else store.loadSample();
  }

  function exportCsv() {
    if (!store.program) return;
    const filename = `ledgerline-${slugFile(store.program.name)}-people.csv`;
    try {
      downloadText(filename, peopleLoadCsv(store.program), 'text/csv');
      logDiagnostic(`Exported people CSV as ${filename}.`, 'info');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      logDiagnostic(`Export CSV failed. ${message}`, 'error');
    }
  }

  if (!store.ready) {
    return (
      <div className="boot">
        Loading the plan stored in this browser…
        <DiagnosticsPanel />
      </div>
    );
  }

  return (
    <div className={aiOpen ? 'app ai-open' : 'app'}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <div className="brand">
          <span className="mark" aria-hidden="true" />
          <div>
            <div className="brand-name">LEDGERLINE</div>
            <div className="brand-sub">{store.program?.name ?? 'Contract planning board'}</div>
          </div>
        </div>
        <Menu label="Program" items={[
          { label: 'New plan', run: () => store.program ? store.openDialog({ type: 'confirm-new-plan' }) : newPlan() },
          { label: 'Open plan…', run: () => fileRef.current?.click() },
          { label: 'Import people CSV…', disabled, run: () => store.openDialog({ type: 'import-people' }) },
          { label: 'Export plan (JSON)', disabled, testId: 'export-json', run: () => store.openDialog({ type: 'export-plan' }) },
          { label: 'Saved versions', disabled, testId: 'saved-versions', run: () => store.openDialog({ type: 'versions' }) },
          { label: 'Export people CSV', disabled, testId: 'export-csv', run: exportCsv },
          { label: 'Compare with file…', disabled, run: () => document.querySelector<HTMLInputElement>('[data-testid="compare-file"]')?.click() },
          { label: 'Program settings', disabled, run: () => store.setView('plan') },
          { label: 'Load sample', testId: 'load-sample', run: requestSample },
          null,
          { label: 'Keyboard shortcuts', run: () => store.openDialog({ type: 'shortcuts' }) },
          { label: 'Diagnostics', testId: 'diagnostics-toggle', run: () => store.openDialog({ type: 'diagnostics' }) },
          null,
          { label: 'Clear local data…', testId: 'clear-data', danger: true, run: () => store.openDialog({ type: 'confirm-clear' }) },
        ]} />
        <Menu label="View" items={[
          { disabled: mode !== 'normal', label: layout.inspectorOpen ? 'Hide inspector' : 'Show inspector', run: () => update({ inspectorOpen: !layout.inspectorOpen }) },
          { disabled: mode !== 'normal', label: 'Reset workspace layout', testId: 'reset-layout', run: () => {
            update(DEFAULT_LAYOUT);
            store.setStatus('Workspace layout reset.');
          } },
        ]} />
        <div className="viewtabs" role="tablist" aria-label="Views">
          <Tab id="gantt" label="Timeline" />
          <Tab id="people" label="People" />
          <Tab id="hours" label="Hours" />
          <Tab id="funds" label="Funds" />
          <Tab id="plan" label="Plan" />
        </div>
        <button type="button" onClick={store.undo} disabled={!store.canUndo} title="Undo (Ctrl+Z)" aria-keyshortcuts="Control+Z">Undo</button>
        <button type="button" onClick={store.redo} disabled={!store.canRedo} title="Redo (Ctrl+Shift+Z)" aria-keyshortcuts="Control+Shift+Z">Redo</button>
        {store.activeDraft ?
          <button className="draft-chip" onClick={() => document.querySelector<HTMLInputElement>('[data-testid="draft-name"]')?.focus()}>
            Draft: {store.activeDraft.name}
          </button> :
          <button className="primary" data-testid="new-draft" disabled={disabled} onClick={store.createDraft}>New draft</button>}
        <div className="header-assistant-slot">
          <button type="button" disabled={focused} data-testid="ai-toggle" aria-pressed={aiOpen} aria-controls="ai-panel" onClick={() => setAssistant(aiOpen ? 'hidden' : 'open')}>Assistant</button>
        </div>
      </header>
      <CompareFileInput />
      {store.program && <DraftBar />}
      {store.program ? (
        <>
          <Summary />
          <div className={`workspace ${mode}`}>
            <main id="main" className="main">
              <ViewBody view={store.view}>
                {store.view === 'gantt' && <Gantt key={store.planFile?.planId} />}
                {store.view === 'people' && <PeopleBoard />}
                {store.view === 'hours' && <HoursView />}
                {store.view === 'funds' && <FundsView />}
                {store.view === 'plan' && <PlanEditor />}
              </ViewBody>
            </main>
            {mode !== 'normal' ? null : layout.inspectorOpen ?
              <Splitter field="inspectorWidth" /> :
              <button className="reopen" aria-label="Show inspector" onClick={() => update({ inspectorOpen: true })}>«</button>}
            <Inspector />
          </div>
          <ImpactPanel />
        </>
      ) : (
        <EmptyState onSample={requestSample} onImport={() => fileRef.current?.click()} />
      )}
      <input
        ref={fileRef}
        data-testid="import-file"
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void openFile(file);
        }}
      />
      {dragging && <div className="drop-mask">Drop a Ledgerline JSON file</div>}
      {store.status && <div className="status" role="status">{store.status}
        <button className="ghost" aria-label="Dismiss notification" onClick={store.clearStatus}>×</button>
      </div>}
      {assistant !== 'off' && <AiPanel key={store.planFile?.planId} visible={aiOpen} onClose={() => setAssistant('hidden')} />}
      <Dialogs />
    </div>
  );
}

function Tab({ id, label }: { id: ViewId; label: string }) {
  const { view, setView, program } = useStore();
  return (
    <button type="button" role="tab" disabled={!program} aria-selected={view === id} data-testid={`view-${id}`} onClick={() => setView(id)}>
      {label}
    </button>
  );
}

function Summary() {
  const { program, setView, saved, openDialog } = useStore();
  if (!program) return null;
  const planned = plannedHours(program.taskOrders.flatMap((taskOrder) => taskOrder.projects.flatMap((project) => project.tasks)));
  const ceiling = program.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.ceilingHours, 0);
  const projects = program.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.projects.length, 0);
  const over = overAllocatedPeople(program);
  return (
    <div className="strip">
      <Issues program={program} />
      <span>{program.taskOrders.length} task orders</span>
      <span>{projects} projects</span>
      <span>{planned}h planned / {ceiling}h ceiling</span>
      {over.length > 0 ? (
        <button type="button" onClick={() => setView('people')}>⚠ {over.length} people over 100%</button>
      ) : (
        <span className="ok">Nobody over 100%</span>
      )}
      <span className="spacer" />
      {isSampleProgram(program) && <span className="sample-chip">Fictional sample</span>}
      <button className="storage-chip" onClick={() => openDialog({ type: 'storage' })}>
        {saved ? 'Saved in this browser' : 'Not saved — storage unavailable'}
      </button>
    </div>
  );
}

function EmptyState({ onSample, onImport }: { onSample: () => void; onImport: () => void }) {
  const newPlan = useNewPlan();
  return (
    <div className="empty">
      <div className="empty-card">
        <p className="eyebrow">Ledgerline</p>
        <h1>Task-order planning board</h1>
        <p>
          Group work by task order, project, and task. Watch periods of performance, deliverable dates,
          hour ceilings, and who is booked past a full week. Shift a project and read the conflicts before you keep the change.
        </p>
        <div className="empty-actions">
          <button type="button" className="primary" onClick={newPlan}>New plan</button>
          <button type="button" onClick={onImport}>Open plan</button>
          <button onClick={onSample}>Explore sample</button>
        </div>
        <ul>
          <li>The sample is fictional: Program Sentinel Mesa, task orders like TO-1847, people like A. Rivera.</li>
          <li>Opening a file reads it on this computer. Nothing is uploaded.</li>
          <li>The plan is kept in this browser until you clear local data.</li>
        </ul>
      </div>
    </div>
  );
}
