import { useRef, useState } from 'react';
import { isIsoDate, todayIso } from '../logic/dates';
import { applyFundsImport, parseFundsText, previewFundsImport, type FundsParse, type FundsPreviewRow } from '../logic/funds-import';
import { formatMoney, formatRatio, percentBand, applyFundsEdit, baselineFigures, previousSunday, type FundsEdit } from '../logic/funds';
import { replaceProgramFields } from '../logic/mutate';
import { useStore } from '../store';

export function FundsView() {
  const { program, apply } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ name: string; parsed: FundsParse; rows: FundsPreviewRow[] } | null>(null);
  if (!program) return null;
  const rows = program.taskOrders.map(order => ({ order, figures: baselineFigures(program, order) }));
  const sum = (field: Exclude<keyof ReturnType<typeof baselineFigures>, 'asOf'>) =>
    rows.reduce((total, row) => total + row.figures[field], 0);
  const spendable = sum('spendable');
  const totals = {
    ceiling: sum('ceiling'), fee: sum('fee'), spendable, expended: sum('expended'),
    remaining: sum('remaining'), forecastAfter: sum('forecastAfter'), projected: sum('projected'),
    pctForecast: spendable ? (sum('expended') + sum('forecastAfter')) / spendable : 0,
  };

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
        Each task order's funds start from a baseline as-of date. Spendable is ceiling minus fee. Ledgerline subtracts what was expended as of the baseline date, then the forecast cost of assigned hours after that date (through task end or the period of performance, at each person's fully burdened rate). Only ceiling, fee, expended, and the baseline date are editable; everything else is calculated. A negative projected balance is an overrun.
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
      <div className="funds-scroll" role="region" aria-label="Task order funds" tabIndex={0}>
        <table className="funds-table">
          <thead>
            <tr>
              <th>Task order</th>
              <th>Baseline as of</th>
              <th>Ceiling</th>
              <th>Fee</th>
              <th>Spendable</th>
              <th>Expended as of baseline</th>
              <th>Remaining</th>
              <th>Forecast after baseline</th>
              <th>% forecast</th>
              <th>Projected under/overrun</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ order, figures }) => (
              <tr key={order.id} data-entity={order.id}>
                <td>{order.number}<div className="muted">{order.title}</div></td>
                <MoneyCells figures={figures} number={order.number} commit={(edit) => {
                  const funds = applyFundsEdit(order.funds, edit, previousSunday(todayIso()));
                  const taskOrders = program.taskOrders.map(item => item === order ? { ...order, funds } : item);
                  apply(replaceProgramFields(program, { ...program, taskOrders }, `Edited funds for ${order.number}`));
                }} />
              </tr>
            ))}
            <tr className="totals">
              <td>Total</td>
              <MoneyCells figures={totals} />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MoneyCells({ figures, number, commit }: {
  figures: Omit<ReturnType<typeof baselineFigures>, 'pctExpended' | 'asOf'> & { asOf?: string };
  number?: string;
  commit?: (edit: FundsEdit) => void;
}) {
  function input(field: keyof FundsEdit, label: string) {
    const value = figures[field] ?? '';
    if (!commit) return typeof value === 'number' ? formatMoney(value) : null;
    return (
      <input
        key={field + value}
        type={field === 'asOf' ? 'date' : 'number'}
        step={field === 'asOf' ? 1 : 'any'}
        aria-label={`${label} for ${number}`}
        defaultValue={value}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={({ currentTarget }) => {
          const next = field === 'asOf' ? currentTarget.value : currentTarget.valueAsNumber;
          currentTarget.value = String(value);
          if (next === value) return;
          if (typeof next === 'string') {
            if (isIsoDate(next)) commit?.({ asOf: next });
          } else if (Number.isFinite(next)) commit?.({ [field]: next });
        }}
      />
    );
  }
  return (
    <>
      <td>{input('asOf', 'Baseline as of')}</td>
      <td>{input('ceiling', 'Ceiling')}</td>
      <td>{input('fee', 'Fee')}</td>
      <td>{formatMoney(figures.spendable)}</td>
      <td>{input('expended', 'Expended')}</td>
      <td>{formatMoney(figures.remaining)}</td>
      <td>{formatMoney(figures.forecastAfter)}</td>
      <td className={`pct ${percentBand(figures.pctForecast)}`}>{formatRatio(figures.pctForecast)}</td>
      <td className={figures.projected < -0.5 ? 'bad' : undefined}>{formatMoney(figures.projected)}</td>
    </>
  );
}
