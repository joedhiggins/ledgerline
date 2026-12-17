import { DraftTimeline } from './DraftTimeline';
import { useEffect, useMemo, useState } from 'react';
import { DraftConfirmControl, draftApplyBlocked } from './DraftConfirm';
import { reviewSummary } from '../logic/review-summary';
import { formatHours } from '../logic/format';
import { formatMoney } from '../logic/funds';
import { draftConfirmReasons } from '../logic/ai/confirm';
import { applyDraftEdits, draftIsStale, draftReviewRows } from '../logic/draft';
import { warningText } from '../logic/messages';
import { useStore } from '../store';

export function DraftReview({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const draft = store.drafts.find((item) => item.id === store.reviewDraftId) ?? store.activeDraft ?? store.drafts[0] ?? null;
  const committed = store.planFile;
  const appliedDraft = useMemo(() => draft && committed && applyDraftEdits(committed, draft.edits), [draft, committed]);
  const working = appliedDraft?.ok ? appliedDraft.program : null;
  const summary = useMemo(() => {
    if (!draft || !committed || !working) return null;
    return reviewSummary(committed, working, draft.name);
  }, [committed, draft, working]);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    setConfirmed(false);
  }, [draft?.id, draft?.updatedAt]);

  if (appliedDraft && !appliedDraft.ok) {
    return <p className="conflict">Cannot replay these edits on the committed plan. {appliedDraft.errors.join(' ')}</p>;
  }
  if (!draft || !committed || !working || !summary) return null;
  const { comparison } = summary;
  const stale = draftIsStale(draft, committed);
  const rows = draftReviewRows(draft);
  const conflicts = comparison.warnings;
  const blocked = draftApplyBlocked(draft, confirmed);

  return (
    <section className="review-content"
      data-testid="draft-review"
      aria-labelledby="draft-review-title"
    >
      <h2 id="draft-review-title">Review {draft.name}</h2>
      <section className="review-summary" data-testid="review-summary">
        <h3>Impact against committed plan</h3>
        <p data-testid="review-staffing"><strong>Staffing</strong> {summary.added.length} added · {summary.removed.length} removed · {summary.reassigned.length} reassigned</p>
        <p data-testid="review-hours"><strong>Planned hours</strong> {summary.hours > 0 ? '+' : ''}{formatHours(summary.hours)} h</p>
        <div data-testid="review-funding">
          <strong>Funding changes</strong>
          {!summary.funds.length && ' None'}
          {summary.funds.map(row => (
            <p key={row.id}>{row.number} · forecast cost {formatMoney(row.cost)} · projected balance {formatMoney(row.balance)}</p>
          ))}
        </div>
        <p data-testid="review-dates"><strong>Dates</strong> {summary.moved} tasks moved · {summary.deliverables} deliverables moved · {summary.popChanges} PoP dates changed · {summary.overruns} new PoP conflicts</p>
        <details data-testid="review-issues">
          <summary>Issues · {summary.introduced.length} new · {summary.resolved.length} resolved</summary>
          {summary.introduced.map(issue => <p key={issue.key}>New · {issue.text}</p>)}
          {summary.resolved.map(issue => <p key={issue.key}>Resolved · {issue.text}</p>)}
        </details>
        <button type="button" data-testid="review-open-compare" onClick={() => store.openDraftCompare(draft.id)}>Open full compare</button>
      </section>
      {stale && <p className="conflict">The committed plan changed after this draft started. This preview replays the edits on the current plan. Individual acceptance is disabled.</p>}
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
        <button type="button" onClick={onClose}>Close</button>
        <button type="button" data-testid="discard-draft-review" onClick={() => store.discardDraft(draft.id)}>Discard</button>
        <button type="button" className="primary" data-testid="apply-draft-review" disabled={blocked || store.activeDraft?.id !== draft.id} onClick={() => store.applyActiveDraft({ confirmed: true })}>Apply</button>
      </div>
    </section>
  );
}
