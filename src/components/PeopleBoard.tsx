import { useLayout } from './LayoutContext';
import { useLayoutEffect, useState } from 'react';
import { logDiagnostic } from '../diagnostics';
import { downloadText } from '../logic/download';
import { slugFile } from '../logic/format';
import { peopleRosterCsv } from '../logic/people-csv';
import { PeopleLoad } from './PeopleLoad';
import { PeopleTimeline } from './PeopleTimeline';
import { useStore } from '../store';

export function PeopleBoard() {
  const { openDialog, program } = useStore();
  const [mode, setMode] = useState<'load' | 'timeline'>('timeline');
  const { target } = useLayout();
  useLayoutEffect(() => {
    if (target?.view === 'people') setMode('load');
  }, [target]);
  return (
    <div className="people-board">
      <div className="toolbar">
        <div className="zoom" role="group" aria-label="People view">
          <button type="button" aria-pressed={mode === 'timeline'} onClick={() => setMode('timeline')}>Timeline</button>
          <button type="button" aria-pressed={mode === 'load'} onClick={() => setMode('load')}>Week load</button>
        </div>
        <button type="button" onClick={() => openDialog({ type: 'add-person' })}>Add person</button>
        <button type="button" onClick={() => openDialog({ type: 'import-people' })}>Import people CSV…</button>
        <button
          type="button"
          data-testid="export-roster"
          disabled={!program}
          onClick={() => {
            if (!program) return;
            const filename = `ledgerline-${slugFile(program.name)}-roster.csv`;
            try {
              downloadText(filename, peopleRosterCsv(program), 'text/csv');
              logDiagnostic(`Exported people roster as ${filename}.`, 'info');
            } catch (error) {
              const message = error instanceof Error ? error.message : 'unknown error';
              logDiagnostic(`Export roster failed. ${message}`, 'error');
            }
          }}
        >
          Export roster
        </button>
        <span className="muted">Edit a person from their row. Exclamation marks are days over that person's daily capacity.</span>
      </div>
      {mode === 'timeline' ? <PeopleTimeline /> : <PeopleLoad />}
    </div>
  );
}
