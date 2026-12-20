import { parseDate } from './dates.js';
import { DefinitionError } from './errors.js';
import { dotnetReplace } from './regex.js';
import { compilePattern, render, template, type Variables } from './template.js';

/** A filter as a definition writes it. */
export interface FilterDefinition {
  name: string;
  args?: unknown;
}

/** A filter, checked and ready to run. */
export type Filter = (value: string, variables: Variables) => string;

// Text from a site is cut to this length before filters run, so no pattern takes long on it.
const maxLength = 4096;

/** Checks the filters and compiles their patterns. Throws a `DefinitionError` for any problem. */
export function compileFilters(definitions: readonly FilterDefinition[] = []): Filter[] {
  return definitions.map(compileFilter);
}

export function applyFilters(
  value: string,
  filters: readonly Filter[],
  variables: Variables,
): string {
  return filters.reduce((current, filter) => filter(current, variables), value.slice(0, maxLength));
}

function compileFilter({ name, args }: FilterDefinition): Filter {
  const list = (Array.isArray(args) ? (args as unknown[]) : args === undefined ? [] : [args]).map(
    (value) =>
      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value),
  );
  const arg = (index: number) => {
    const value = list[index];
    if (value === undefined) throw new DefinitionError(`the ${name} filter is missing an argument`);
    return value;
  };
  // Text arguments are templates, so they can name settings and other fields.
  const text = (index: number) => {
    const source = arg(index);
    template(source);
    return (variables: Variables) => render(source, variables);
  };

  switch (name) {
    case 'append': {
      const suffix = text(0);
      return (value, variables) => value + suffix(variables);
    }
    case 'prepend': {
      const prefix = text(0);
      return (value, variables) => prefix(variables) + value;
    }
    case 'replace': {
      const from = arg(0);
      const to = text(1);
      return (value, variables) => value.replaceAll(from, to(variables));
    }
    case 're_replace': {
      const regex = compilePattern(arg(0));
      const replacement = text(1);
      return (value, variables) => dotnetReplace(value, regex, replacement(variables));
    }
    case 'regexp': {
      const { source, flags } = compilePattern(arg(0));
      const regex = new RegExp(source, flags.replace('g', ''));
      // The first group, or nothing when it doesn't match.
      return (value) => regex.exec(value)?.[1] ?? '';
    }
    case 'split': {
      const separator = arg(0);
      const position = Number(arg(1));
      if (!Number.isInteger(position)) throw new DefinitionError('the split filter needs a number');
      return (value) => {
        const parts = value.split(separator);
        return parts.at(position) ?? '';
      };
    }
    case 'trim': {
      const cutset = list[0];
      if (cutset === undefined) return (value) => value.trim();
      return (value) => trimSet(value, cutset);
    }
    case 'tolower':
      return (value) => value.toLowerCase();
    case 'toupper':
      return (value) => value.toUpperCase();
    case 'urldecode':
      return (value) => decodeForm(value);
    case 'urlencode':
      return (value) => encodeURIComponent(value).replaceAll('%20', '+');
    case 'querystring': {
      const parameter = arg(0);
      return (value) => {
        const query = value.includes('?') ? value.slice(value.indexOf('?') + 1) : value;
        return new URLSearchParams(query.split('#')[0]).get(parameter) ?? '';
      };
    }
    case 'dateparse': {
      const format = arg(0);
      // Fails now for a format it can't read, not on the first result.
      parseDate('', format);
      return (value) => parseDate(value, format) ?? '';
    }
    default:
      throw new DefinitionError(`the ${name} filter is not supported`);
  }
}

function trimSet(value: string, cutset: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && cutset.includes(value.charAt(start))) start += 1;
  while (end > start && cutset.includes(value.charAt(end - 1))) end -= 1;
  return value.slice(start, end);
}

function decodeForm(value: string): string {
  try {
    return decodeURIComponent(value.replaceAll('+', ' '));
  } catch {
    return value;
  }
}
