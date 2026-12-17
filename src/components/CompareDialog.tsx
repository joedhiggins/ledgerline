import { DraftTimeline } from './DraftTimeline';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DraftConfirmControl, draftApplyBlocked } from './DraftConfirm';
import { comparePlans, groupChanges, type PlanChange } from '../logic/compare';
import { formatShort } from '../logic/dates';
import { formatMoney } from '../logic/funds';
import { formatHours, formatPercent } from '../logic/format';
import { warningText } from '../logic/messages';
import { useStore } from '../store';

export function CompareDialog() {
  const store = useStore();
  const view = store.compareView;
  const comparison = useMemo(() => (view ? comparePlans(view.left, view.right, view.title) : null), [view]);
  const drift = useMemo(
    () => (view?.driftLeft && view.driftRight ? comparePlans(view.driftLeft, view.driftRight, 'Base drift') : null),
    [view],
  );
  const ref = useRef<HTMLDialogElement>(null);
  const draft = view?.draftId ? store.drafts.find((item) => item.id === view.draftId) ?? null : null;
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    setConfirmed(false);
  }, [view?.draftId, draft?.updatedAt]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.open) return;
    el.showModal();
    return () => el.close();
  }, [view]);
  if (!view || !comparison) return null;
  const blocked = draftApplyBlocked(draft, confirmed);
  const groups = groupChanges(comparison.changes);

  return (
    <dialog
      ref={ref}
      className="modal compare-modal"
      data-testid="compare-dialog"
      aria-labelledby="compare-title"
      onCancel={store.closeCompare}
    >
      <h2 id="compare-title">{view.title}</h2>
      {view.note && <p>{view.note}</p>}
      <p className="muted">{view.leftLabel} compared with {view.rightLabel}. {comparison.changes.length} changes. {comparison.matchedByName} matched by name.</p>
      {drift && (
        <details>
          <summary>Committed plan changed since the draft started ({drift.changes.length} differences)</summary>
          <ChangeGroups groups={groupChanges(drift.changes)} />
        </details>
      )}
      <div className="compare-grid">
        <section>
          <h3>Changes</h3>
          {draft ? (
            <DraftTimeline base={view.left} draft={view.right}>
              <ChangeGroups groups={groups} />
            </DraftTimeline>
          ) : groups.length === 0 ? <p className="muted">The two plans match.</p> : <ChangeGroups groups={groups} />}
        </section>
        <section>
          <h3>Schedule shifts</h3>
          {comparison.scheduleShifts.tasks.length === 0 && comparison.scheduleShifts.deliverables.length === 0 ? (
            <p className="muted">No dates moved.</p>
          ) : (
            <ul className="compare-scroll">
              {comparison.scheduleShifts.tasks.map((move) => (
                <li key={move.taskId}>{move.name}: {formatShort(move.from)} → {formatShort(move.to)}{move.direct ? '' : ' · follows a predecessor'}</li>
              ))}
              {comparison.scheduleShifts.deliverables.map((move) => (
                <li key={move.id}>{move.name}: {formatShort(move.from)} → {formatShort(move.to)}</li>
              ))}
            </ul>
          )}
          <h3>Dependencies</h3>
          {comparison.dependencyEffects.length === 0 ? <p className="muted">No dependency changes.</p> : (
            <ul className="compare-scroll">
              {comparison.dependencyEffects.map((effect, index) => (
                <li key={`${effect.kind}-${index}`}>{effect.text}</li>
              ))}
            </ul>
          )}
          <h3>Period of performance</h3>
          {comparison.popOverruns.length === 0 ? <p className="muted">Nothing new falls outside a period of performance.</p> : (
            <ul>{comparison.popOverruns.map((warning, index) => <li key={index} className="conflict">{warningText(warning)}</li>)}</ul>
          )}
          <h3>Hour ceilings</h3>
          {comparison.ceilings.length === 0 ? <p className="muted">Planned hours, funded hours, and ceilings are unchanged.</p> : (
            <ul className="compare-scroll">
              {comparison.ceilings.map((row) => (
                <li key={`${row.scope}-${row.id}`}>
                  {row.name}: {formatHours(row.beforePlanned)}h → {formatHours(row.afterPlanned)}h planned
                  {' · '}{formatPercent(row.beforePercentOfCeiling)} → {formatPercent(row.afterPercentOfCeiling)} of ceiling
                  {' · '}{formatPercent(row.beforePercentOfFunded)} → {formatPercent(row.afterPercentOfFunded)} of funded
                </li>
              ))}
            </ul>
          )}
          <h3>People load</h3>
          {comparison.loadChanges.length === 0 ? <p className="muted">No weekly load changed.</p> : (
            <ul className="compare-scroll">
              {comparison.loadChanges.map((row) => (
                <li key={`${row.personId}-${row.weekStart}`}>
                  {row.personName}, week of {formatShort(row.weekStart)}: {formatHours(row.beforeHours)}h ({formatPercent(row.beforePercent)}) → {formatHours(row.afterHours)}h ({formatPercent(row.afterPercent)})
                </li>
              ))}
            </ul>
          )}
          <h3>Funds</h3>
          {comparison.funds.length === 0 ? <p className="muted">No change in projected under or overrun.</p> : (
            <ul>
              {comparison.funds.map((row) => (
                <li key={row.taskOrderId}>{row.number}: {formatMoney(row.beforeProjected)} → {formatMoney(row.afterProjected)}</li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <DraftConfirmControl draft={draft} confirmed={confirmed} onConfirmed={setConfirmed} />
      <div className="dialog-actions">
        <button type="button" data-testid="close-compare" onClick={store.closeCompare}>Close</button>
        {view.draftId && !view.pendingApply && (
          <>
            <button type="button" data-testid="discard-draft-compare" onClick={() => store.discardDraft(view.draftId!)}>Discard draft</button>
            <button type="button" className="primary" data-testid="apply-draft-compare" disabled={blocked} onClick={() => store.applyActiveDraft({ confirmed: true })}>Apply draft</button>
          </>
        )}
        {view.pendingApply && (
          <button type="button" className="primary" data-testid="apply-draft-confirm" disabled={blocked} onClick={() => store.confirmApplyDraft({ confirmed: true })}>
            Apply onto current plan
          </button>
        )}
      </div>
    </dialog>
  );
}

function ChangeGroups({ groups }: { groups: { title: string; changes: PlanChange[] }[] }) {
  return (
    <div className="compare-scroll">
      {groups.map((group) => (
        <section key={group.title}>
          <h4>{group.title}</h4>
          <ul>
            {group.changes.map((change) => (
              <li key={change.id}>
                <span className="tag">{change.status}</span> {change.name}
                {change.field ? ` · ${change.field}` : ''}
                {change.before || change.after ? `: ${change.before ?? '—'} → ${change.after ?? '—'}` : ''}
                {change.matchedBy === 'name' ? ' · matched by name' : ''}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
