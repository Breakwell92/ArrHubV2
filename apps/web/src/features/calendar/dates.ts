/**
 * Calendar dates. The server sends dates without a time, such as 2026-12-21, so each one is a day
 * on the wall calendar. They are read as local days, and "today" is today in the browser's time
 * zone, never in UTC.
 */

/** A date such as 2026-12-21. */
export type Day = string;

const pad = (value: number) => String(value).padStart(2, '0');

/** The local day a moment falls on. */
export const dayOf = (date: Date): Day =>
  `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Today, in the browser's time zone. */
export const localToday = (now = new Date()): Day => dayOf(now);

/** Local noon of a day, so no daylight saving change moves it to another day. */
export const toDate = (day: Day): Date => {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12);
};

export const isDay = (value: unknown): value is Day =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayOf(toDate(value)) === value;

export const addDays = (day: Day, count: number): Day => {
  const date = toDate(day);
  date.setDate(date.getDate() + count);
  return dayOf(date);
};

export const addMonths = (day: Day, count: number): Day => {
  const date = toDate(day);
  date.setDate(1);
  date.setMonth(date.getMonth() + count);
  return dayOf(date);
};

/** Whole days from one day to another. */
export const daysBetween = (from: Day, to: Day): number =>
  Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000);

/** 1 is Monday and 7 is Sunday, as in `Intl.Locale`. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** The first day of the week where the browser's language is used. Monday if it can't say. */
export const localeWeekStart = (language = navigator.language): Weekday => {
  try {
    const locale = new Intl.Locale(language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: Weekday };
      weekInfo?: { firstDay: Weekday };
    };
    return locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? 1;
  } catch {
    return 1;
  }
};

const weekdayOf = (day: Day): Weekday => (toDate(day).getDay() || 7) as Weekday;

export const startOfWeek = (day: Day, weekStart: Weekday): Day =>
  addDays(day, -((weekdayOf(day) - weekStart + 7) % 7));

export const startOfMonth = (day: Day): Day => `${day.slice(0, 7)}-01`;

export const sameMonth = (left: Day, right: Day) => left.slice(0, 7) === right.slice(0, 7);

/** Days in order, from the first to the last, both included. */
export const daysFrom = (from: Day, to: Day): Day[] =>
  Array.from({ length: daysBetween(from, to) + 1 }, (_, index) => addDays(from, index));

/** The seven days of the week a day is in. */
export const weekOf = (day: Day, weekStart: Weekday): Day[] => {
  const first = startOfWeek(day, weekStart);
  return daysFrom(first, addDays(first, 6));
};

/** Whole weeks covering the month a day is in, so the grid starts and ends on a full row. */
export const monthGrid = (day: Day, weekStart: Weekday): Day[][] => {
  const first = startOfWeek(startOfMonth(day), weekStart);
  const last = addDays(startOfMonth(addMonths(day, 1)), -1);
  const weeks: Day[][] = [];
  for (let start = first; start <= last; start = addDays(start, 7)) {
    weeks.push(daysFrom(start, addDays(start, 6)));
  }
  return weeks;
};

const format = (day: Day, options: Intl.DateTimeFormatOptions) =>
  toDate(day).toLocaleDateString(undefined, options);

/** Such as Today, Tomorrow, Yesterday or Wednesday 23 December, with the year if it isn't this one. */
export const dayHeading = (day: Day, today: Day): string => {
  const offset = daysBetween(today, day);
  if (offset === 0) return 'Today';
  if (offset === 1) return 'Tomorrow';
  if (offset === -1) return 'Yesterday';
  return format(day, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }),
  });
};

/** Such as Mon 21 Dec. */
export const shortDate = (day: Day): string =>
  format(day, { weekday: 'short', day: 'numeric', month: 'short' });

/** Such as Mon, for the head of a column. */
export const weekdayName = (day: Day, width: 'short' | 'long' = 'short'): string =>
  format(day, { weekday: width });

/** Such as 21 – 27 Dec 2026, for a week. */
export const rangeLabel = (from: Day, to: Day): string =>
  new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatRange(toDate(from), toDate(to));

/** Such as December 2026. */
export const monthLabel = (day: Day): string => format(day, { month: 'long', year: 'numeric' });

/** Such as Monday 21 December 2026, for a screen reader. */
export const fullDate = (day: Day): string =>
  format(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
