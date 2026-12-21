import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  dayHeading,
  dayOf,
  daysBetween,
  isDay,
  localeWeekStart,
  localToday,
  monthGrid,
  startOfWeek,
  weekOf,
} from './dates';

describe('calendar dates', () => {
  it('takes today from the local clock, not UTC', () => {
    // Late evening locally is often tomorrow in UTC, and the other way round.
    expect(localToday(new Date(2026, 11, 21, 23, 59))).toBe('2026-12-21');
    expect(localToday(new Date(2026, 11, 21, 0, 1))).toBe('2026-12-21');
    expect(dayOf(new Date(2027, 0, 3))).toBe('2027-01-03');
  });

  it('counts days across months, years and clock changes', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    // Across the spring and autumn clock changes in Europe and the US.
    expect(addDays('2026-03-07', 30)).toBe('2026-04-06');
    expect(addDays('2026-10-24', 10)).toBe('2026-11-03');
    expect(daysBetween('2026-12-21', '2027-01-04')).toBe(14);
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-01');
  });

  it('checks a date from the address', () => {
    expect(isDay('2026-12-21')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('tomorrow')).toBe(false);
    expect(isDay(undefined)).toBe(false);
  });

  it('starts the week on the day the language uses', () => {
    expect(localeWeekStart('en-GB')).toBe(1);
    expect(localeWeekStart('en-US')).toBe(7);
    expect(localeWeekStart('not a language')).toBe(1);
    // 2026-12-23 is a Wednesday.
    expect(startOfWeek('2026-12-23', 1)).toBe('2026-12-21');
    expect(startOfWeek('2026-12-23', 7)).toBe('2026-12-20');
    expect(startOfWeek('2026-12-20', 1)).toBe('2026-12-14');
    expect(weekOf('2026-12-23', 1)).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ]);
  });

  it('lays a month out in whole weeks', () => {
    const december = monthGrid('2026-12-21', 1);
    expect(december).toHaveLength(5);
    expect(december[0]?.[0]).toBe('2026-11-30');
    expect(december.at(-1)?.at(-1)).toBe('2027-01-03');
    // March 2026 starts on a Sunday and has 31 days, so with Monday first it needs six rows.
    expect(monthGrid('2026-03-10', 1)).toHaveLength(6);
    expect(monthGrid('2026-03-10', 7)).toHaveLength(5);
  });

  it('names the days around today', () => {
    expect(dayHeading('2026-12-21', '2026-12-21')).toBe('Today');
    expect(dayHeading('2026-12-22', '2026-12-21')).toBe('Tomorrow');
    expect(dayHeading('2026-12-20', '2026-12-21')).toBe('Yesterday');
    const later = dayHeading('2026-12-24', '2026-12-21');
    expect(later).toMatch(/Thursday/);
    expect(later).not.toMatch(/2026/);
    expect(dayHeading('2027-01-04', '2026-12-21')).toMatch(/2027/);
  });
});
