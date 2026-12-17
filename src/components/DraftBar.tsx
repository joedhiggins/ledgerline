import { collapsedChangeCount } from '../logic/draft';
import { useEffect, useState } from 'react';
import { readJsonFile } from '../logic/download';
import { validateProgram } from '../logic/validate';
import { useStore } from '../store';

export function DraftBar() {
  const store = useStore();
  const active = store.activeDraft;
  const [renaming, setRenaming] = useState(active?.name ?? '');
  useEffect(() => {
    setRenaming(active?.name ?? '');
  }, [active?.id, active?.name]);
  if (!store.program) return null;

  const count = active ? collapsedChangeCount(active) : 0;
  return (
    <div className={active ? 'draftbar active' : 'draftbar'} data-testid="draft-bar">
      {active ? (
        <>
          <strong>Draft</strong>
          <input
            type="text"
            aria-label="Draft name"
            data-testid="draft-name"
            value={renaming}
            onChange={(event) => setRenaming(event.target.value)}
            onBlur={() => {
              store.renameDraft(active.id, renaming || active.name);
              setRenaming(active.name);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            }}
          />
          <button type="button" data-testid="rename-draft" onClick={() => document.querySelector<HTMLInputElement>('[data-testid="draft-name"]')?.select()}>Rename</button>
          <span data-testid="draft-change-count">{count} {count === 1 ? 'change' : 'changes'}</span>
          {store.draftStale && <span className="conflict">Committed plan changed</span>}
          <button type="button" className="primary" data-testid="review-draft" onClick={() => store.reviewDraft(active.id)}>Review changes</button>
          <button type="button" data-testid="compare-draft" onClick={() => store.openDraftCompare(active.id)}>Compare</button>
          <button type="button" className="danger" data-testid="discard-draft" onClick={() => store.discardDraft(active.id)}>Discard</button>
        </>
      ) : <strong data-testid="committed-label">Editing committed plan</strong>}
      {store.drafts.length > 0 && (
        <label className="draft-switch">
          Open
          <select
            data-testid="draft-switch"
            value={active?.id ?? ''}
            onChange={(event) => store.switchDraft(event.target.value || null)}
          >
            <option value="">Committed plan</option>
            {store.drafts.map((draft) => (
              <option key={draft.id} value={draft.id}>{draft.name}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function CompareFileInput() {
  const store = useStore();
  return (
    <input
      data-testid="compare-file"
      type="file"
      accept="application/json,.json"
      hidden
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        void readJsonFile(file)
          .then((json) => {
            const parsed = validateProgram(json);
            store.compareWithProgram(parsed, file.name);
          })
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : 'The file is not a Ledgerline plan.';
            store.openDialog({ type: 'message', title: 'Could not compare that file', message });
          });
      }}
    />
  );
}
