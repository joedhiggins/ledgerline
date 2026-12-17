import { addDays, formatIso, parseIso } from './dates';

export function federalHolidays(year: number) {
  function holiday(name: string, month: number, day: number) {
    const date = formatIso(new Date(year, month - 1, day));
    const weekday = parseIso(date).getDay();
    const observed = weekday === 6 ? addDays(date, -1) : weekday === 0 ? addDays(date, 1) : date;
    return { name, date, observed };
  }

  function nthWeekday(month: number, nth: number, weekday = 1) {
    const first = new Date(year, month - 1, 1).getDay();
    return 1 + (weekday - first + 7) % 7 + 7 * (nth - 1);
  }

  const lastMonday = 31 - (new Date(year, 4, 31).getDay() + 6) % 7;
  return [
    holiday("New Year's Day", 1, 1),
    holiday('Martin Luther King Jr. Day', 1, nthWeekday(1, 3)),
    holiday("Washington's Birthday", 2, nthWeekday(2, 3)),
    holiday('Memorial Day', 5, lastMonday),
    holiday('Juneteenth', 6, 19),
    holiday('Independence Day', 7, 4),
    holiday('Labor Day', 9, nthWeekday(9, 1)),
    holiday('Columbus Day', 10, nthWeekday(10, 2)),
    holiday('Veterans Day', 11, 11),
    holiday('Thanksgiving Day', 11, nthWeekday(11, 4, 4)),
    holiday('Christmas Day', 12, 25),
  ];
}

const calendars = new Map<number, Map<string, string>>();

export function observedHolidayName(iso: string): string | null {
  const year = Number(iso.slice(0, 4));
  let calendar = calendars.get(year);
  if (!calendar) {
    calendar = new Map(federalHolidays(year).map(h => [h.observed, h.name]));
    // Next January's Saturday holiday falls on this year's final Friday.
    const nextNewYear = federalHolidays(year + 1)[0]!;
    calendar.set(nextNewYear.observed, nextNewYear.name);
    calendars.set(year, calendar);
  }
  return calendar.get(iso) ?? null;
}
