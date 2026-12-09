import { autoHours, inferCycle, resolveCycle, type TaskCycle } from '../logic/cycle';

export function CycleField({
  name,
  cycle,
  onChange,
}: {
  name: string;
  cycle: TaskCycle | undefined;
  onChange: (cycle: TaskCycle | undefined) => void;
}) {
  const inferred = inferCycle(name);
  return (
    <label className="field">
      Cycle
      <select
        aria-label="Cycle"
        value={cycle ?? ''}
        onChange={(event) => onChange(event.target.value ? (event.target.value as TaskCycle) : undefined)}
      >
        <option value="">Inferred from name ({inferred})</option>
        <option value="planning">Planning</option>
        <option value="reporting">Reporting</option>
        <option value="execution">Execution</option>
        <option value="other">Other</option>
      </select>
    </label>
  );
}

export function AutoHoursControl({
  start,
  durationDays,
  name,
  cycle,
  onApply,
}: {
  start: string;
  durationDays: number;
  name: string;
  cycle: TaskCycle | undefined;
  onApply: (hours: number) => void;
}) {
  const estimate = autoHours(start, durationDays, resolveCycle({ name, cycle }));
  return (
    <div className="auto-hours">
      <button type="button" title={estimate.hint} disabled={!estimate.ok} onClick={() => onApply(estimate.hours)}>
        Auto hours
      </button>
      <p className="muted">{estimate.hint}</p>
    </div>
  );
}
