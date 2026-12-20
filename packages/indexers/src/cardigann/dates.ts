import { DefinitionError } from './errors.js';

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

type Part = 'year' | 'shortYear' | 'month' | 'monthName' | 'day' | 'hour' | 'hour12' | 'minute';
type Field = Part | 'second' | 'fraction' | 'ampm' | 'zone' | 'ignored';

interface Format {
  regex: RegExp;
  fields: Field[];
}

const formats = new Map<string, Format>();

// .NET's custom format specifiers, longest first.
const specifiers: readonly [string, string, Field][] = [
  ['yyyy', String.raw`(\d{4})`, 'year'],
  ['yy', String.raw`(\d{2})`, 'shortYear'],
  ['MMMM', String.raw`([a-z]+)`, 'monthName'],
  ['MMM', String.raw`([a-z]{3})`, 'monthName'],
  ['MM', String.raw`(\d{2})`, 'month'],
  ['M', String.raw`(\d{1,2})`, 'month'],
  ['dddd', String.raw`([a-z]+)`, 'ignored'],
  ['ddd', String.raw`([a-z]{3})`, 'ignored'],
  ['dd', String.raw`(\d{2})`, 'day'],
  ['d', String.raw`(\d{1,2})`, 'day'],
  ['HH', String.raw`(\d{2})`, 'hour'],
  ['H', String.raw`(\d{1,2})`, 'hour'],
  ['hh', String.raw`(\d{2})`, 'hour12'],
  ['h', String.raw`(\d{1,2})`, 'hour12'],
  ['mm', String.raw`(\d{2})`, 'minute'],
  ['m', String.raw`(\d{1,2})`, 'minute'],
  ['ss', String.raw`(\d{2})`, 'second'],
  ['s', String.raw`(\d{1,2})`, 'second'],
  ['fff', String.raw`(\d{3})`, 'fraction'],
  ['ff', String.raw`(\d{2})`, 'fraction'],
  ['f', String.raw`(\d)`, 'fraction'],
  ['tt', String.raw`([ap]m)`, 'ampm'],
  ['zzz', String.raw`([+-]\d{2}:\d{2})`, 'zone'],
  ['zz', String.raw`([+-]\d{2})`, 'zone'],
  ['z', String.raw`([+-]\d{1,2})`, 'zone'],
  ['K', String.raw`(Z|[+-]\d{2}:\d{2})?`, 'zone'],
];

function compile(format: string): Format {
  let source = '';
  const fields: Field[] = [];
  let index = 0;
  while (index < format.length) {
    const rest = format.slice(index);
    const specifier = specifiers.find(([token]) => rest.startsWith(token));
    if (specifier) {
      source += specifier[1];
      fields.push(specifier[2]);
      index += specifier[0].length;
      continue;
    }
    const char = format.charAt(index);
    if (char === "'" || char === '"') {
      const end = format.indexOf(char, index + 1);
      if (end === -1) throw new DefinitionError(`the date format ${format} has an open quote`);
      source += escapeText(format.slice(index + 1, end));
      index = end + 1;
    } else if (char === '\\') {
      source += escapeText(format.charAt(index + 1));
      index += 2;
    } else if (/\s/.test(char)) {
      source += String.raw`\s+`;
      while (/\s/.test(format.charAt(index))) index += 1;
    } else if (/[fFgt]/.test(char)) {
      throw new DefinitionError(`the date format ${format} uses ${char}, which is not supported`);
    } else {
      source += escapeText(char);
      index += 1;
    }
  }
  return { regex: new RegExp(String.raw`^\s*${source}\s*$`, 'i'), fields };
}

const escapeText = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');

/**
 * Reads a date in a .NET custom format, as the `dateparse` filter does, and returns it in ISO
 * 8601. A date without a zone is taken as UTC. Throws a `DefinitionError` for a format it can't
 * read, and returns undefined for text that doesn't fit.
 */
export function parseDate(text: string, format: string): string | undefined {
  let compiled = formats.get(format);
  if (!compiled) {
    compiled = compile(format);
    formats.set(format, compiled);
  }
  const match = compiled.regex.exec(text);
  if (!match) return undefined;
  const parts: Partial<Record<Field, string>> = {};
  compiled.fields.forEach((field, index) => {
    const value = match[index + 1];
    if (value !== undefined) parts[field] = value;
  });

  const number = (field: Field, fallback: number) =>
    parts[field] === undefined ? fallback : Number(parts[field]);
  const shortYear = number('shortYear', -1);
  // .NET puts two-digit years from 50 in the 1900s.
  const year = shortYear >= 0 ? (shortYear < 50 ? 2000 : 1900) + shortYear : number('year', 1970);
  const monthName = parts.monthName?.slice(0, 3).toLowerCase();
  const month = monthName === undefined ? number('month', 1) : months.indexOf(monthName) + 1;
  let hour = number('hour', 0);
  if (parts.hour12 !== undefined) {
    hour = Number(parts.hour12) % 12;
    if (parts.ampm?.toLowerCase() === 'pm') hour += 12;
  }
  const fraction = Number(`0.${parts.fraction ?? '0'}`);
  const time = Date.UTC(
    year,
    month - 1,
    number('day', 1),
    hour,
    number('minute', 0),
    number('second', 0),
    Math.round(fraction * 1000),
  );
  const offset = zoneMinutes(parts.zone);
  const date = new Date(time - offset * 60_000);
  // Date.UTC rolls 31 February into March. That isn't a date the site meant.
  if (month < 1 || month > 12 || new Date(time).getUTCMonth() !== month - 1) return undefined;
  return toIso(date);
}

function zoneMinutes(zone: string | undefined): number {
  const match = /^([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zone ?? '');
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === '-' ? -minutes : minutes;
}

/** ISO 8601, or undefined for a year the contract doesn't take. */
function toIso(date: Date): string | undefined {
  if (Number.isNaN(date.getTime())) return undefined;
  const iso = date.toISOString();
  return iso.length === 24 ? iso : undefined;
}

/**
 * The `date` field: Unix time in seconds or milliseconds, or a date with its zone, such as one
 * from `dateparse`. A date without a zone is taken as UTC.
 */
export function readDate(text: string): string | undefined {
  const value = text.trim();
  if (/^\d{9,10}$/.test(value)) return toIso(new Date(Number(value) * 1000));
  if (/^\d{12,13}$/.test(value)) return toIso(new Date(Number(value)));
  if (!/^\d{4}-\d\d-\d\d|[a-z]{3}/i.test(value)) return undefined;
  const hasZone = /(?:[+-]\d\d:?\d\d|\dZ|UTC?|GMT)$/i.test(value);
  const time = (hasZone ? [value] : [`${value}Z`, `${value} GMT`])
    .map((candidate) => Date.parse(candidate))
    .find((candidate) => !Number.isNaN(candidate));
  return time === undefined ? undefined : toIso(new Date(time));
}
