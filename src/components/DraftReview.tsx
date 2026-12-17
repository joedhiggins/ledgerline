import { DraftTimeline } from './DraftTimeline';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DraftConfirmControl, draftApplyBlocked } from './DraftConfirm';
import { comparePlans } from '../logic/compare';
import { draftConfirmReasons } from '../logic/ai/confirm';
import { materializeDraft, draftIsStale, draftReviewRows, SMALL_DRAFT_MAX_CHANGES } from '../logic/draft';
import { warningText } from '../logic/messages';
import { useStore } from '../store';

export function DraftReview() {
  const store = useStore();
  const draft = store.drafts.find((item) => item.id === store.reviewDraftId) ?? null;
  const committed = store.planFile;
  const appliedDraft = useMemo(() => draft && materializeDraft(draft), [draft]);
  const working = appliedDraft?.ok ? appliedDraft.program : store.program;
  const comparison = useMemo(() => {
    if (!draft || !committed) return null;
    return comparePlans(committed, working ?? committed, draft.name);
  }, [committed, draft, working]);
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    setConfirmed(false);
  }, [draft?.id, draft?.updatedAt]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.open) return;
    el.showModal();
    return () => el.close();
  }, [draft]);
  if (!draft || !committed || !working) return null;
  const stale = draftIsStale(draft, committed);
  const rows = draftReviewRows(draft);
  const conflicts = comparison?.warnings ?? [];
  const blocked = draftApplyBlocked(draft, confirmed);

  return (
    <dialog
      ref={ref}
      className="modal compare-modal"
      data-testid="draft-review"
      aria-labelledby="draft-review-title"
      onCancel={store.closeReview}
    >
      <h2 id="draft-review-title">Review {draft.name}</h2>
      <p className="muted">
        Compact review for up to {SMALL_DRAFT_MAX_CHANGES} changes. A date slide counts as one change, however many bars move.
      </p>
      {stale && <p className="conflict">The committed plan changed after this draft started. Accept is off until you apply or discard the whole draft.</p>}
      <DraftTimeline base={committed} draft={working} />
        {rows.length === 0 ? (
          <p>This draft has no changes yet.</p>
        ) : (
          <ul className="change-list" data-testid="draft-changes">
            {rows.map((row) => (
              <li key={row.ids.join('|')} className="change-line">
                <div>
                  <p>
                    <strong>{row.summary}</strong>
                  </p>
                  {row.detail.split('\n').map((line) => (
                    <p key={line} className="muted">{line}</p>
                  ))}
                </div>
                <span className="row-actions">
                  <button
                    type="button"
                    data-testid="accept-change"
                    disabled={stale || (blocked && draftConfirmReasons({ ...draft, edits: draft.edits.filter((edit) => row.ids.includes(edit.id)) }).length > 0)}
                    onClick={() => store.acceptDraftEdit(draft.id, row.ids, { confirmed: true })}
                  >
                    Accept
                  </button>
                  <button type="button" data-testid="reject-change" onClick={() => store.rejectDraftEdit(draft.id, row.ids)}>
                    Reject
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      <h3>Impacts</h3>
      {conflicts.length === 0 ? (
        <p className="muted">No new period, ceiling, or load conflicts against the committed plan.</p>
      ) : (
        <ul>
          {conflicts.slice(0, 8).map((warning, index) => (
            <li key={`${warning.kind}-${index}`} className="conflict">{warningText(warning)}</li>
          ))}
        </ul>
      )}
      <p className="muted">
        {(comparison?.scheduleShifts.tasks.length ?? 0)} schedule shifts · {(comparison?.loadChanges.length ?? 0)} load changes · {(comparison?.ceilings.length ?? 0)} hour-ceiling changes
      </p>
      <DraftConfirmControl draft={draft} confirmed={confirmed} onConfirmed={setConfirmed} />
      <div className="dialog-actions">
        <button type="button" onClick={store.closeReview}>Close</button>
        <button type="button" data-testid="review-open-compare" onClick={() => store.openDraftCompare(draft.id)}>Open full compare</button>
        <button type="button" data-testid="discard-draft-review" onClick={() => store.discardDraft(draft.id)}>Discard</button>
        <button type="button" className="primary" data-testid="apply-draft-review" disabled={blocked} onClick={() => store.applyActiveDraft({ confirmed: true })}>Apply</button>
      </div>
    </dialog>
  );
}
