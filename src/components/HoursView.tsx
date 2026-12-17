import { useMemo } from 'react';
import { formatShort, taskEnd, weeksSpanning, maxIso, minIso } from '../logic/dates';
import { formatHours, hourVariance } from '../logic/format';
import { cumulativeBurn } from '../logic/load';
import { plannedHours } from '../logic/tree';
import { useStore } from '../store';
import type { Project, Task, TaskOrder } from '../types';

const COLORS = ['#1f6f6a', '#1e3a56', '#a36b24', '#684882', '#6e5433', '#3d6b8c', '#8d2f2c'];

export function HoursView() {
  const { program, setSelection } = useStore();
  const rows = useMemo(() => {
    if (!program) return [];
    return program.taskOrders.map((taskOrder) => {
      const projects = taskOrder.projects.map((project) => ({
        project,
        planned: plannedHours(project.tasks),
      }));
      const planned = plannedHours(taskOrder.projects.flatMap((project) => project.tasks));
      const tasks = taskOrder.projects.flatMap((project) => project.tasks);
      return { taskOrder, projects, planned, tasks };
    });
  }, [program]);

  if (!program) return null;
  const totalPlanned = rows.reduce((sum, row) => sum + row.planned, 0);
  const totalCeiling = program.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.ceilingHours, 0);
  const totalFunded = program.taskOrders.reduce((sum, taskOrder) => sum + taskOrder.fundedHours, 0);

  return (
    <div className="hours">
      <div className="toolbar">
        <span className="muted">
          Planned {formatHours(totalPlanned)}h · funded {formatHours(totalFunded)}h · ceiling {formatHours(totalCeiling)}h.
          Burn is the planned spread of task hours across weekdays, not actuals.
        </span>
      </div>
      <div className="hours-scroll" data-testid="hours-view">
        {rows.map((row, index) => (
          <OrderCard key={row.taskOrder.id} {...row} colorIndex={index} onOpen={() => setSelection({ kind: 'task-order', id: row.taskOrder.id })} />
        ))}
      </div>
    </div>
  );
}

function OrderCard({
  taskOrder,
  projects,
  planned,
  tasks,
  colorIndex,
  onOpen,
}: {
  taskOrder: TaskOrder;
  projects: { project: Project; planned: number }[];
  planned: number;
  tasks: Task[];
  colorIndex: number;
  onOpen: () => void;
}) {
  const scale = Math.max(planned, taskOrder.ceilingHours, taskOrder.fundedHours, 1);
  const dates = tasks.flatMap((task) => [task.start, taskEnd(task.start, task.durationDays)]);
  const start = minIso(dates.length ? dates : [taskOrder.popStart]);
  const end = maxIso(dates.length ? dates : [taskOrder.popEnd]);
  const weeks = start && end ? weeksSpanning(start, end) : [];
  const burn = cumulativeBurn(tasks, weeks);
  const over = planned > taskOrder.ceilingHours + 0.05;
  const overFunded = planned > taskOrder.fundedHours + 0.05;

  return (
    <article className="card" data-entity={taskOrder.id}>
      <header>
        <div>
          <h2>{taskOrder.number}</h2>
          <div className="muted">{taskOrder.title} · {taskOrder.pws}</div>
          <div className="muted">PoP {formatShort(taskOrder.popStart)} – {formatShort(taskOrder.popEnd)}</div>
        </div>
        <button type="button" onClick={onOpen}>Edit task order</button>
      </header>
      <div className="metrics">
        <div><strong className={over ? 'bad' : undefined}>{formatHours(planned)} h</strong><span>Planned hours</span></div>
        <div><strong>{formatHours(taskOrder.fundedHours)} h</strong><span>Funded</span></div>
        <div><strong>{formatHours(taskOrder.ceilingHours)} h</strong><span>Ceiling</span></div>
        <div className="variance">
          <strong className={overFunded ? 'bad' : undefined}>{hourVariance(planned, taskOrder.fundedHours, 'funding')}</strong>
          <span>Funded variance</span>
        </div>
        <div className="variance">
          <strong className={over ? 'bad' : undefined}>{hourVariance(planned, taskOrder.ceilingHours, 'ceiling')}</strong>
          <span>Remaining ceiling</span>
        </div>
      </div>
      <div className="meter" aria-hidden="true">
        {projects.map((item, index) => {
          const previous = projects.slice(0, index).reduce((sum, project) => sum + project.planned, 0);
          return (
            <div
              key={item.project.id}
              className="meter-seg"
              title={`${item.project.name}: ${formatHours(item.planned)}h`}
              style={{
                left: `${(previous / scale) * 100}%`,
                width: `${(item.planned / scale) * 100}%`,
                background: COLORS[(colorIndex + index) % COLORS.length],
              }}
            />
          );
        })}
        <i className="meter-line" style={{ left: `${(taskOrder.ceilingHours / scale) * 100}%` }} title="Ceiling" />
        <i className="meter-line funded" style={{ left: `${(taskOrder.fundedHours / scale) * 100}%` }} title="Funded" />
      </div>
      <div className="meter-caption">
        <span>Projects stacked · navy tick is the ceiling · brass tick is funded.</span>
      </div>
      <BurnChart burn={burn} ceiling={taskOrder.ceilingHours} funded={taskOrder.fundedHours} />
      <table className="hours-table">
        <thead>
          <tr>
            <th>Project</th>
            <th>Planned (h)</th>
            <th>Funded (h)</th>
            <th>Ceiling (h)</th>
            <th>Funded variance</th>
            <th>Remaining ceiling</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((item) => {
            const projectOver = item.planned > item.project.ceilingHours + 0.05;
            const projectFunded = item.planned > item.project.fundedHours + 0.05;
            return (
              <tr key={item.project.id} data-entity={item.project.id}>
                <td>{item.project.code} · {item.project.name}</td>
                <td>{formatHours(item.planned)}</td>
                <td>{formatHours(item.project.fundedHours)}</td>
                <td>{formatHours(item.project.ceilingHours)}</td>
                <td className={projectFunded ? 'bad' : undefined}>{hourVariance(item.planned, item.project.fundedHours, 'funding')}</td>
                <td className={projectOver ? 'bad' : undefined}>{hourVariance(item.planned, item.project.ceilingHours, 'ceiling')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </article>
  );
}

function BurnChart({
  burn,
  ceiling,
  funded,
}: {
  burn: { weekStart: string; hours: number; cumulative: number }[];
  ceiling: number;
  funded: number;
}) {
  if (burn.length === 0) return <p className="muted">No tasks to burn yet.</p>;
  const width = 720;
  const height = 150;
  const padL = 36;
  const padB = 22;
  const padT = 10;
  const maxY = Math.max(ceiling, funded, burn[burn.length - 1]?.cumulative ?? 0, 1) * 1.08;
  const x = (index: number) => padL + (burn.length === 1 ? 0 : (index / (burn.length - 1)) * (width - padL - 8));
  const y = (value: number) => height - padB - (value / maxY) * (height - padB - padT);
  const line = burn.map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(index)} ${y(point.cumulative)}`).join(' ');
  const area = `${line} L ${x(burn.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`;
  const ticks = [0, Math.round(maxY / 2), Math.round(maxY)];
  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Cumulative planned hours. The dashed line is the ceiling and the dotted line is funded.">
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={padL} x2={width - 8} y1={y(tick)} y2={y(tick)} stroke="#eee8dc" />
          <text x={0} y={y(tick) + 3}>{tick}</text>
        </g>
      ))}
      <line x1={padL} x2={width - 8} y1={y(ceiling)} y2={y(ceiling)} stroke="#1a3148" strokeDasharray="4 3" />
      <line x1={padL} x2={width - 8} y1={y(funded)} y2={y(funded)} stroke="#9a6a28" strokeDasharray="2 3" />
      <path d={area} fill="#d5ebe7" />
      <path d={line} fill="none" stroke="#1a6b66" strokeWidth="2" />
    </svg>
  );
}
