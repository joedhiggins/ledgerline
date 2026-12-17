import { describe, expect, it } from 'vitest';
import { federalHolidays, observedHolidayName } from './holidays';

describe('observed federal holidays', () => {
  it('applies the weekday rules and fixed dates', () => {
    expect(federalHolidays(2026).map(h => h.observed)).toEqual([
      '2026-01-01', '2026-01-19', '2026-02-16', '2026-05-25', '2026-06-19',
      '2026-07-03', '2026-09-07', '2026-10-12', '2026-11-11', '2026-11-26', '2026-12-25',
    ]);
    expect(observedHolidayName('2027-05-31')).toBe('Memorial Day');
    expect(observedHolidayName('2027-11-25')).toBe('Thanksgiving Day');
  });

  it('moves weekend dates to adjacent weekdays', () => {
    expect(observedHolidayName('2021-06-18')).toBe('Juneteenth');
    expect(observedHolidayName('2021-07-05')).toBe('Independence Day');
    expect(observedHolidayName('2021-12-24')).toBe('Christmas Day');
    expect(observedHolidayName('2023-01-02')).toBe("New Year's Day");
    expect(observedHolidayName('2021-07-04')).toBeNull();
  });

  it('finds January holidays observed in December', () => {
    expect(federalHolidays(2022)[0]).toEqual({
      date: '2022-01-01', observed: '2021-12-31', name: "New Year's Day",
    });
    expect(observedHolidayName('2021-12-31')).toBe("New Year's Day");
    expect(observedHolidayName('2022-01-03')).toBeNull();
  });
});
