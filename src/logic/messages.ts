import { formatShort } from './dates';
import { formatHours, formatPercent } from './format';
import type { ImpactWarning } from './impact';

export function warningText(warning: ImpactWarning): string {
  switch (warning.kind) {
    case 'outside-pop': {
      const when =
        warning.entity === 'deliverable'
          ? `is dated ${formatShort(warning.date)}`
          : `${warning.dateLabel} ${formatShort(warning.date)}`;
      const scope = warning.scope === 'project' ? `${warning.scopeName} period of performance` : `${warning.scopeName} period of performance`;
      const fresh = warning.introduced ? '' : ' It was already outside.';
      return `${warning.name} ${when}, outside the ${scope} (${formatShort(warning.popStart)} – ${formatShort(warning.popEnd)}).${fresh}`;
    }
    case 'over-allocation':
      return `${warning.personName}, week of ${formatShort(warning.weekStart)}: ${formatHours(warning.beforeHours)} (${formatPercent(warning.beforePercent)}) → ${formatHours(warning.afterHours)} (${formatPercent(warning.afterPercent)}) of a ${formatHours(warning.capacity)}h week.${warning.introduced ? '' : ' Already over, and now higher.'}`;
    case 'ceiling':
      return `${warning.name} planned hours went from ${formatHours(warning.beforePlanned)} to ${formatHours(warning.afterPlanned)}, above the ${formatHours(warning.ceiling)}h ceiling.`;
    case 'constraint-held':
      return `${warning.name} could not start on ${formatShort(warning.requestedStart)}. A predecessor holds it at ${formatShort(warning.actualStart)}.`;
    case 'cycle':
      return `Dependency cycle across ${warning.taskIds.length} tasks. Those dates may not be fully resolved.`;
    case 'unresolved':
      return 'The schedule did not settle after this edit. Check for a dependency cycle.';
    default: {
      const never: never = warning;
      return never;
    }
  }
}
