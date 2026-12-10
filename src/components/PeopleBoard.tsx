import { useState } from 'react';
import { PeopleLoad } from './PeopleLoad';
import { PeopleTimeline } from './PeopleTimeline';
import { useStore } from '../store';

export function PeopleBoard() {
  const { openDialog } = useStore();
  const [mode, setMode] = useState<'load' | 'timeline'>('timeline');
  return (
    <div className="people-board">
      <div className="toolbar">
        <div className="zoom" role="group" aria-label="People view">
          <button type="button" aria-pressed={mode === 'timeline'} onClick={() => setMode('timeline')}>Timeline</button>
          <button type="button" aria-pressed={mode === 'load'} onClick={() => setMode('load')}>Week load</button>
        </div>
        <button type="button" onClick={() => openDialog({ type: 'add-person' })}>Add person</button>
        <button type="button" onClick={() => openDialog({ type: 'import-people' })}>Import CSV</button>
        <span className="muted">Edit a person from their row. Red marks are days over that person's daily capacity.</span>
      </div>
      {mode === 'timeline' ? <PeopleTimeline /> : <PeopleLoad />}
    </div>
  );
}
