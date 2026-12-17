import type { CSSProperties } from 'react';
import { diffDays, eachDate, isWeekend } from '../logic/dates';
import { observedHolidayName } from '../logic/holidays';

export function dayShading(start: string, end: string, px: number) {
  const stops: string[] = [];
  const titles = [];
  for (const date of eachDate(start, end)) {
    const name = observedHolidayName(date);
    if (!name && !isWeekend(date)) continue;
    const left = diffDays(start, date) * px;
    const right = left + px;
    const color = name ? 'rgba(239, 185, 45, .22)' : 'rgba(80, 91, 105, .09)';
    stops.push(`transparent ${left}px, ${color} ${left}px ${right}px, transparent ${right}px`);
    if (name) {
      titles.push(<span key={date} title={name} style={{ position: 'absolute', top: 0, bottom: 0, left, width: px }} />);
    }
  }
  const style = {
    '--day-shading': stops.length ? `linear-gradient(to right, ${stops.join(', ')})` : 'none',
  } as CSSProperties;
  return { style, titles };
}
