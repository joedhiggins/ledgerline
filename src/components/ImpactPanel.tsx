import { useLayout } from './LayoutContext';
import { Splitter } from './Splitter';
import { formatShort } from '../logic/dates';
import { formatMoney } from '../logic/funds';
import { warningText } from '../logic/messages';
import { useStore } from '../store';

export function ImpactPanel() {
  const { layout } = useLayout();
  const { activeDraft, impact, pendingMove, dismissImpact, undo, showPrevious, setShowPrevious, setMoveMode, setIncludeOtherProjects, confirmMove, cancelMove } = useStore();
  if (!impact && !pendingMove) return null;
  const conflicts = impact?.warnings ?? [];
  return (
    <section style={{ height: layout.impactHeight }} className="impact" data-testid="impact-panel" aria-live="polite">
      <Splitter field="impactHeight" />
      <div className="impact-head">
        <h2>Impact{impact ? ` · ${impact.action}` : ''}</h2>
        <span className="muted">
          {impact ? `${impact.moves.length} tasks moved · ${impact.deliverableMoves.length} deliverables moved · ${conflicts.length} conflicts` : 'Choose how far this move reaches.'}
        </span>
        <span className="spacer" />
        <label className="check">
          <input type="checkbox" checked={showPrevious} onChange={(event) => setShowPrevious(event.target.checked)} />
          Show previous dates
        </label>
        {pendingMove ? (
          <>
            {activeDraft && <small>Kept automatically on your next action</small>}
            <button type="button" className="primary" data-testid="confirm-move" onClick={confirmMove}>Confirm</button>
            <button type="button" data-testid="cancel-move" onClick={cancelMove}>Cancel</button>
          </>
        ) : (
          <>
            <button type="button" className="primary" data-testid="undo" onClick={undo}>Undo</button>
            <button type="button" onClick={dismissImpact}>Dismiss</button>
          </>
        )}
      </div>
      {pendingMove && (
        <fieldset className="move-modes" data-testid="move-modes">
          <legend>Move</legend>
          {([
            ['item', 'This item only'],
            ['dependents', 'With dependents'],
            ['connected', 'All connected'],
            ['future', 'All future in this project'],
          ] as const).map(([mode, label]) => (
            <label key={mode} className="check">
              <input
                type="radio"
                name="move-mode"
                data-testid={`move-mode-${mode}`}
                checked={pendingMove.mode === mode}
                onChange={() => setMoveMode(mode)}
              />
              {label}
            </label>
          ))}
          {pendingMove.mode === 'future' && (
            <label className="check">
              <input
                type="checkbox"
                data-testid="include-other-projects"
                checked={pendingMove.includeOtherProjects}
                onChange={(event) => setIncludeOtherProjects(event.target.checked)}
              />
              Include other projects
            </label>
          )}
        </fieldset>
      )}
      {impact && <div className="impact-grid">
        <div>
          <p>Change · {impact.hoursDelta} h · {formatMoney(impact.costDelta)} forecast cost · {impact.warnings.filter(w => w.kind === 'over-allocation' && w.introduced).length} new overloads · {impact.resolved.length} cleared</p>
          <h3>Conflicts</h3>
          {conflicts.length === 0 ? (
            <p className="muted">Nothing falls outside a period of performance, no ceiling was crossed, and nobody newly went over 100%.</p>
          ) : (
            <ul>
              {conflicts.map((warning, index) => (
                <li key={`${warning.kind}-${index}`} className="conflict">{warningText(warning)}</li>
              ))}
            </ul>
          )}
          {impact.resolved.length > 0 && (
            <details>
              <summary>{impact.resolved.length} over-allocated weeks cleared</summary>
              <ul>
                {impact.resolved.map((item) => (
                  <li key={`${item.personId}-${item.weekStart}`}>
                    {item.personName}, week of {formatShort(item.weekStart)}: {Math.round(item.beforePercent)}% → {Math.round(item.afterPercent)}%
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div>
          <h3>Funds</h3>
          {impact.funds.length === 0 ? <p className="muted">No change in projected under or overrun.</p> : (
            <ul>
              {impact.funds.map((row) => {
                const delta = row.afterProjected - row.beforeProjected;
                return (
                  <li key={row.taskOrderId} className={row.afterProjected < -0.5 ? 'bad' : undefined}>
                    {row.number}: projected {formatMoney(row.beforeProjected)} → {formatMoney(row.afterProjected)} ({delta < -0.5 ? formatMoney(delta) : `+${formatMoney(delta)}`})
                  </li>
                );
              })}
            </ul>
          )}
          <h3>What moved</h3>
          <ul>
            {impact.moves.map((move) => (
              <li key={move.taskId} className="move">
                {move.name}
                <span className="tag">{move.taskOrderNumber}</span>
                <div>{formatShort(move.from)} → {formatShort(move.to)} · {move.direct ? 'shifted directly' : 'dependency'}</div>
              </li>
            ))}
            {impact.deliverableMoves.map((move) => (
              <li key={move.id} className="move">
                {move.name}
                <span className="tag">deliverable</span>
                <div>{formatShort(move.from)} → {formatShort(move.to)}</div>
              </li>
            ))}
          </ul>
        </div>
      </div>}
    </section>
  );
}
