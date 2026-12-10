import { formatShort } from '../logic/dates';
import { formatMoney, formatRatio, percentBand, taskOrderFigures, type FundsFigures } from '../logic/funds';
import { useStore } from '../store';

export function FundsView() {
  const { program } = useStore();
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
      <p className="muted">
        Forecast is assigned hours after each task order's as-of Sunday, through the task end or the period of performance, whichever is earlier, times that person's hourly rate.
        A negative projected balance is an overrun.
      </p>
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
