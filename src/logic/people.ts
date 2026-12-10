import type { Person } from '../types';

export function personRate(person: Pick<Person, 'hourlyRate'>): number {
  return person.hourlyRate ?? 0;
}

/** Hours per weekday. Older files stored a weekly capacity; five weekdays is the bridge. */
export function dailyCapacityHours(person: Pick<Person, 'dailyCapacityHours' | 'weeklyCapacityHours'>): number {
  if (person.dailyCapacityHours !== undefined && person.dailyCapacityHours > 0) return person.dailyCapacityHours;
  if (person.weeklyCapacityHours > 0) return person.weeklyCapacityHours / 5;
  return 8;
}

export function weeklyCapacityFromDaily(daily: number): number {
  return Math.round(daily * 5 * 10) / 10;
}
