import { useMemo, useRef } from 'react';
import { buildIssues, severities, type Issue } from '../logic/issues';
import { useStore } from '../store';
import type { Program } from '../types';
import { useLayout } from './LayoutContext';

export function Issues({ program }: { program: Program }) {
  const issues = useMemo(() => buildIssues(program), [program]);
  const dialog = useRef<HTMLDialogElement>(null);
  const { setSelection, setView } = useStore();
  const { setMode, setTarget } = useLayout();

  function reveal(issue: Issue) {
    if (!setSelection(issue.selection)) return;
    dialog.current?.close();
    setMode('normal');
    setView(issue.view);
    setTarget({ ...issue });
  }

  return (
    <>
      <button onClick={() => dialog.current?.showModal()}>Issues {issues.length}</button>
      <dialog className="modal issues" ref={dialog} aria-label="Planning issues">
        <button className="collapse" onClick={() => dialog.current?.close()}>Close</button>
        <h2>Planning issues</h2>
        {!issues.length && <p>No planning issues found.</p>}
        {severities.map((severity, index) => {
          const group = issues.filter(issue => issue.severity === severity);
          return group.length > 0 && (
            <section key={severity} className={`severity-${index}`}>
              <h3>{severity} ({group.length})</h3>
              {group.map((issue, i) => <button key={i} onClick={() => reveal(issue)}>{issue.text}</button>)}
            </section>
          );
        })}
      </dialog>
    </>
  );
}
