import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { AiPanel } from './components/AiPanel';
import { CompareDialog } from './components/CompareDialog';
import { DiagnosticsPanel } from './components/Diagnostics';
import { DraftBar } from './components/DraftBar';
import { DraftReview } from './components/DraftReview';
import { Dialogs } from './components/Dialogs';
import { Gantt } from './components/Gantt';
import { HoursView } from './components/HoursView';
import { ImpactPanel } from './components/ImpactPanel';
import { Inspector } from './components/Inspector';
import { FundsView } from './components/FundsView';
import { PeopleBoard } from './components/PeopleBoard';
import { PlanEditor } from './components/PlanEditor';
import { buildInfo } from './build-info';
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
        <Shell />
      </StoreProvider>
    </DiagnosticsBoundary>
  );
}

function Shell() {
  const store = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [assistant, setAssistant] = useState<'off' | 'hidden' | 'open'>('off');
  const aiOpen = assistant === 'open';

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
      const parsed = validatePlanFile(await readJsonFile(file));
      const message = `Loaded ${file.name}. Stored only in this browser.`;
      if ((store.planFile?.drafts?.length ?? 0) > 0) {
        store.openDialog({ type: 'confirm-import', program: parsed, filename: file.name });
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

  function exportJson() {
    if (!store.planFile) return;
    const filename = `ledgerline-${slugFile(store.planFile.name)}.json`;
    try {
      downloadText(filename, `${JSON.stringify(store.planFile, null, 2)}\n`, 'application/json');
      logDiagnostic(`Exported JSON as ${filename}.`, 'info');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      logDiagnostic(`Export JSON failed. ${message}`, 'error');
    }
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
        <div className="top-actions">
          <button type="button" className="primary" data-testid="load-sample" onClick={requestSample}>Load sample</button>
          <button type="button" onClick={() => fileRef.current?.click()}>Import JSON</button>
          <button type="button" data-testid="export-json" onClick={exportJson} disabled={!store.program}>Export JSON</button>
          <button type="button" data-testid="export-csv" onClick={exportCsv} disabled={!store.program}>Export people CSV</button>
          <button type="button" onClick={store.undo} disabled={!store.canUndo} title="Undo (Ctrl+Z)">Undo</button>
          <button type="button" onClick={store.redo} disabled={!store.canRedo} title="Redo (Ctrl+Shift+Z)">Redo</button>
          <button type="button" data-testid="ai-toggle" aria-pressed={aiOpen} onClick={() => setAssistant(aiOpen ? 'hidden' : 'open')}>Assistant</button>
          <button type="button" className="danger" data-testid="clear-data" onClick={() => store.openDialog({ type: 'confirm-clear' })}>Clear local data</button>
        </div>
      </header>
      <div className="banner">
        <span>
          {store.program && isSampleProgram(store.program) ? (
            <><strong>Fictional sample.</strong> Sentinel Mesa is invented. It is not a real program, contract, or person.</>
          ) : (
            <><strong>This browser only.</strong> Plans are not uploaded.</>
          )}
        </span>
        <span>
          {buildInfo.offline
            ? 'This copy is served on this computer. The assistant, when you open it, uses this server.'
            : 'Network connections are blocked. Data stays in local storage until you clear it.'}
        </span>
      </div>
      {store.program && <DraftBar />}
      {store.program ? (
        <>
          <Summary />
          <div className="workspace">
            <main id="main" className="main">
              <div className="viewtabs" role="tablist" aria-label="Views">
                <Tab id="gantt" label="Timeline" />
                <Tab id="people" label="People" />
                <Tab id="hours" label="Hours" />
                <Tab id="funds" label="Funds" />
                <Tab id="plan" label="Plan" />
              </div>
              <div className="viewbody">
                {store.view === 'gantt' && <Gantt />}
                {store.view === 'people' && <PeopleBoard />}
                {store.view === 'hours' && <HoursView />}
                {store.view === 'funds' && <FundsView />}
                {store.view === 'plan' && <PlanEditor />}
              </div>
            </main>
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
      {store.status && <div className="status" role="status">{store.status}</div>}
      {assistant !== 'off' && <AiPanel key={store.planFile?.planId} visible={aiOpen} onClose={() => setAssistant('hidden')} />}
      <DiagnosticsPanel />
      <DraftReview />
      <CompareDialog />
      <Dialogs />
    </div>
  );
}

function Tab({ id, label }: { id: ViewId; label: string }) {
  const { view, setView } = useStore();
  return (
    <button type="button" role="tab" aria-selected={view === id} data-testid={`view-${id}`} onClick={() => setView(id)}>
      {label}
    </button>
  );
}

function Summary() {
  const { program, setView } = useStore();
  if (!program) return null;
  const planned = plannedHours(program.taskOrders.flatMap((taskOrder) => taskOrder.projects.flatMap((project) => project.tasks)));
  const ceiling = program.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.ceilingHours, 0);
  const projects = program.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.projects.length, 0);
  const over = overAllocatedPeople(program);
  return (
    <div className="strip">
      <span>{program.taskOrders.length} task orders</span>
      <span>{projects} projects</span>
      <span>{planned}h planned / {ceiling}h ceiling</span>
      {over.length > 0 ? (
        <button type="button" onClick={() => setView('people')}>{over.length} people over 100%</button>
      ) : (
        <span className="ok">Nobody over 100%</span>
      )}
    </div>
  );
}

function EmptyState({ onSample, onImport }: { onSample: () => void; onImport: () => void }) {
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
          <button type="button" className="primary" onClick={onSample}>Load sample data</button>
          <button type="button" onClick={onImport}>Open a JSON file</button>
        </div>
        <ul>
          <li>The sample is fictional: Program Sentinel Mesa, task orders like TO-1847, people like A. Rivera.</li>
          <li>Opening a file reads it on this computer. Nothing is uploaded.</li>
          <li>The plan is kept in this browser until you clear local data or export it.</li>
        </ul>
      </div>
    </div>
  );
}
