import { formatShort } from '../logic/dates';
import { formatMoney } from '../logic/funds';
import { warningText } from '../logic/messages';
import { useStore } from '../store';

export function ImpactPanel() {
  const { impact, dismissImpact, undo, showPrevious, setShowPrevious } = useStore();
  if (!impact) return null;
  const conflicts = impact.warnings;
  return (
    <section className="impact" data-testid="impact-panel" aria-live="polite">
      <div className="impact-head">
        <h2>Impact · {impact.action}</h2>
        <span className="muted">
          {impact.moves.length} tasks moved · {impact.deliverableMoves.length} deliverables moved · {conflicts.length} conflicts
        </span>
        <span className="spacer" />
        <label className="check">
          <input type="checkbox" checked={showPrevious} onChange={(event) => setShowPrevious(event.target.checked)} />
          Show previous dates
        </label>
        <button type="button" className="primary" data-testid="undo" onClick={undo}>Undo</button>
        <button type="button" onClick={dismissImpact}>Dismiss</button>
      </div>
      <div className="impact-grid">
        <div>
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
      </div>
    </section>
  );
}
