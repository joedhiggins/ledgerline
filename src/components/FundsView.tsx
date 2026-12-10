import { useRef, useState } from 'react';
import { formatShort } from '../logic/dates';
import { applyFundsImport, parseFundsText, previewFundsImport, type FundsParse, type FundsPreviewRow } from '../logic/funds-import';
import { formatMoney, formatRatio, percentBand, taskOrderFigures, type FundsFigures } from '../logic/funds';
import { replaceProgramFields } from '../logic/mutate';
import { useStore } from '../store';

export function FundsView() {
  const { program, apply } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ name: string; parsed: FundsParse; rows: FundsPreviewRow[] } | null>(null);
  if (!program) return null;
  const rows = program.taskOrders.map((taskOrder) => ({
    id: taskOrder.id,
    number: taskOrder.number,
    title: taskOrder.title,
    asOf: taskOrder.funds?.asOf,
    figures: taskOrderFigures(program, taskOrder),
  }));
  const totals = rows.reduce(
    (sum, row) => ({
      fundedCost: sum.fundedCost + row.figures.fundedCost,
      fundedFee: sum.fundedFee + row.figures.fundedFee,
      invoiced: sum.invoiced + row.figures.invoiced,
      incurredNotBilled: sum.incurredNotBilled + row.figures.incurredNotBilled,
      forecast: sum.forecast + row.figures.forecast,
    }),
    { fundedCost: 0, fundedFee: 0, invoiced: 0, incurredNotBilled: 0, forecast: 0 },
  );
  const totalFigures = {
    ...totals,
    total: totals.fundedCost + totals.fundedFee,
    balance: totals.fundedCost + totals.fundedFee - totals.invoiced - totals.incurredNotBilled,
    fundedInvoiced: 0,
    fundedExecuted: 0,
    fundedForecasted: 0,
    projected: 0,
  };
  const totalBase = totalFigures.total;
  totalFigures.fundedInvoiced = totalBase > 0 ? totals.invoiced / totalBase : 0;
  totalFigures.fundedExecuted = totalBase > 0 ? (totals.invoiced + totals.incurredNotBilled) / totalBase : 0;
  totalFigures.fundedForecasted = totalBase > 0 ? (totals.invoiced + totals.incurredNotBilled + totals.forecast) / totalBase : 0;
  totalFigures.projected = totalFigures.balance - totals.forecast;

  return (
    <div className="funds" data-testid="funds-view">
      <div className="toolbar">
        <button type="button" onClick={() => fileRef.current?.click()}>Import funds</button>
        <span className="muted">CSV or JSON, one row per task order. Parsed in this browser. Nothing is uploaded.</span>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.json,text/csv,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
              const parsed = parseFundsText(String(reader.result ?? ''), file.name);
              setPreview({ name: file.name, parsed, rows: previewFundsImport(program, parsed.rows) });
            };
            reader.readAsText(file);
          }}
        />
      </div>
      <p className="muted">
        Forecast is assigned hours after each task order's as-of Sunday, through the task end or the period of performance, whichever is earlier, times that person's fully burdened rate. There is no fee or other add-on.
        A negative projected balance is an overrun.
      </p>
      {preview && (
        <div className="funds-preview" data-testid="funds-preview">
          <h3>Preview {preview.name}</h3>
          {preview.parsed.errors.length > 0 ? (
            <ul>{preview.parsed.errors.map((error) => <li key={error}>{error}</li>)}</ul>
          ) : (
            <>
              <p>As of { [...new Set(preview.rows.map((row) => row.asOf))].join(', ') || '—' }.</p>
              <ul>
                {preview.rows.map((row) => (
                  <li key={`${row.line}-${row.taskOrderKey}`}>
                    {row.status === 'unmatched' ? 'Unmatched' : row.status === 'changed' ? 'Changed' : 'Unchanged'}
                    {' '}{row.label ?? row.taskOrderKey}. {row.detail}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="dialog-actions">
            <button type="button" onClick={() => setPreview(null)}>Cancel</button>
            <button
              type="button"
              className="primary"
              disabled={preview.parsed.errors.length > 0 || !preview.rows.some((row) => row.status !== 'unmatched')}
              onClick={() => {
                apply(replaceProgramFields(program, applyFundsImport(program, preview.parsed.rows), `Imported funds from ${preview.name}`));
                setPreview(null);
              }}
            >
              Apply funds
            </button>
          </div>
        </div>
      )}
      <div className="funds-scroll">
        <table className="funds-table">
          <thead>
            <tr>
              <th>Task order</th>
              <th>As of</th>
              <th>Funded cost</th>
              <th>Funded fee</th>
              <th>Total</th>
              <th>Invoiced</th>
              <th>Incurred not billed</th>
              <th>Balance</th>
              <th>Funded/Invoiced</th>
              <th>Funded/Executed</th>
              <th>Forecast</th>
              <th>Funded/Forecasted</th>
              <th>Projected under/overrun</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.number}<div className="muted">{row.title}</div></td>
                <td>{row.asOf ? formatShort(row.asOf) : '—'}</td>
                <MoneyCells figures={row.figures} />
              </tr>
            ))}
            <tr className="totals">
              <td>Total</td>
              <td />
              <MoneyCells figures={totalFigures} />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MoneyCells({ figures }: { figures: FundsFigures }) {
  return (
    <>
      <td>{formatMoney(figures.fundedCost)}</td>
      <td>{formatMoney(figures.fundedFee)}</td>
      <td>{formatMoney(figures.total)}</td>
      <td>{formatMoney(figures.invoiced)}</td>
      <td>{formatMoney(figures.incurredNotBilled)}</td>
      <td>{formatMoney(figures.balance)}</td>
      <td className={`pct ${percentBand(figures.fundedInvoiced)}`}>{formatRatio(figures.fundedInvoiced)}</td>
      <td className={`pct ${percentBand(figures.fundedExecuted)}`}>{formatRatio(figures.fundedExecuted)}</td>
      <td>{formatMoney(figures.forecast)}</td>
      <td className={`pct ${percentBand(figures.fundedForecasted)}`}>{formatRatio(figures.fundedForecasted)}</td>
      <td className={figures.projected < -0.5 ? 'bad' : undefined}>{formatMoney(figures.projected)}</td>
    </>
  );
}
