import { PluginError } from '@arrhub/contracts';
import { compile, selectAll } from 'css-select';
import type { AnyNode, Element } from 'domhandler';
import { findOne, getAttributeValue, textContent } from 'domutils';
import { parseDocument } from 'htmlparser2';
import { DefinitionError } from './errors.js';

/** A row of results: an element of an HTML or XML page, or a value in a JSON answer. */
export type Row =
  | { kind: 'markup'; element: Element; xml: boolean }
  | { kind: 'json'; value: unknown; parent: unknown };

export interface RowsDefinition {
  selector: string;
  attribute?: string | undefined;
  multiple: boolean;
  missingAttributeEqualsNoResults: boolean;
  count?: string | undefined;
}

// More rows than any page of results has. Anything past it is ignored.
const maxRows = 1000;

/** The rows of a page. `selector` and `count` are already rendered. */
export function readRows(body: string, type: 'html' | 'json' | 'xml', rows: RowsDefinition): Row[] {
  if (type === 'json') return jsonRows(parseJson(body), rows);
  const xml = type === 'xml';
  const document = parseDocument(body, { xmlMode: xml });
  return selectAll<AnyNode, Element>(rows.selector, document, { xmlMode: xml })
    .slice(0, maxRows)
    .map((element) => ({ kind: 'markup', element, xml }));
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new PluginError('bad_response', 'the indexer did not send valid JSON');
  }
}

/** The text or attribute a field's selector finds, or undefined when it finds nothing. */
export function selectValue(row: Row, selector: string, attribute?: string): string | undefined {
  if (row.kind === 'json') return toText(jsonPath(row.value, selector, row.parent));
  const element = findElement(row, selector);
  if (!element) return undefined;
  return attribute ? getAttributeValue(element, attribute) : textContent(element);
}

/** For `case` in HTML, where each key is a selector the row's element may match or contain. */
export function matchesSelector(row: Row, selector: string, found: string | undefined): boolean {
  if (row.kind === 'json') return found === selector;
  return findElement(row, selector) !== undefined;
}

const compiled = new Map<string, (element: Element) => boolean>();

/** Throws a `DefinitionError` for a CSS selector that can't be read. */
export function checkSelector(selector: string, xml: boolean): void {
  try {
    compile(selector, { xmlMode: xml });
  } catch {
    throw new DefinitionError(`the selector ${JSON.stringify(selector)} is not valid`);
  }
}

/**
 * The row, when it matches, as in Cardigann, or else the first element in it that does. The
 * selector is matched against the whole page, so `table td` finds a cell of the row.
 */
function findElement(row: Row & { kind: 'markup' }, selector: string): Element | undefined {
  if (selector === '') return row.element;
  const key = `${String(row.xml)} ${selector}`;
  let test = compiled.get(key);
  if (!test) {
    test = compile<AnyNode, Element>(selector, { xmlMode: row.xml });
    compiled.set(key, test);
  }
  if (test(row.element)) return row.element;
  return findOne(test, row.element.children, true) ?? undefined;
}

// JSON

function jsonRows(data: unknown, rows: RowsDefinition): Row[] {
  if (rows.count !== undefined) {
    const count = Number(toText(jsonPath(data, rows.count, undefined)));
    if (Number.isInteger(count) && count < 1) return [];
  }
  const { path, has } = splitFilters(rows.selector);
  const found = jsonPath(data, path, undefined);
  const list = (
    Array.isArray(found) ? (found as unknown[]) : found === undefined ? [] : [found]
  ).filter((item) => has.every(({ key, text, negate }) => negate !== matchesHas(item, key, text)));
  if (rows.attribute === undefined) {
    return list.slice(0, maxRows).map((value) => ({ kind: 'json', value, parent: data }));
  }
  const attribute = rows.attribute;
  return list
    .flatMap((parent): Row[] => {
      const value = isRecord(parent) ? parent[attribute] : undefined;
      if (value === undefined || value === null) {
        if (rows.missingAttributeEqualsNoResults) return [];
        throw new PluginError('bad_response', 'the indexer sent results in an unexpected shape');
      }
      const values = rows.multiple && Array.isArray(value) ? (value as unknown[]) : [value];
      return values.map((item) => ({ kind: 'json', value: item, parent }));
    })
    .slice(0, maxRows);
}

interface HasFilter {
  key: string;
  text: string | undefined;
  negate: boolean;
}

/** `$:has(name)`, `:has(name:contains(text))` and `:not(...)` keep or drop rows by their fields. */
function splitFilters(selector: string): { path: string; has: HasFilter[] } {
  const has: HasFilter[] = [];
  const pattern = /:(has|not)\(([\w.]+)(?::contains\((.*?)\))?\)$/;
  let path = selector.trim();
  let match;
  while ((match = pattern.exec(path)) !== null) {
    has.unshift({ key: match[2] ?? '', text: match[3], negate: match[1] === 'not' });
    path = path.slice(0, match.index);
  }
  return { path, has };
}

function matchesHas(item: unknown, key: string, text: string | undefined): boolean {
  const value = toText(jsonPath(item, key, undefined));
  if (value === undefined) return false;
  return text === undefined || value.includes(text.replace(/^["']|["']$/g, ''));
}

/**
 * A value by a path such as `data.movies`, `$[0].id` or `..title`, where `..` is the row's parent:
 * the object a row of `rows.attribute` came from.
 */
function jsonPath(value: unknown, path: string, parent: unknown): unknown {
  let current = value;
  let rest = path.trim();
  if (rest.startsWith('..')) {
    current = parent;
    rest = rest.slice(2);
  } else if (rest.startsWith('$')) {
    rest = rest.slice(1);
  }
  const parts = rest.match(/[^.[\]]+|\[\d+\]/g) ?? [];
  for (const part of parts) {
    if (part.startsWith('[')) {
      current = Array.isArray(current) ? current[Number(part.slice(1, -1))] : undefined;
    } else {
      current = isRecord(current) && Object.hasOwn(current, part) ? current[part] : undefined;
    }
  }
  return current;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Text for a value. A list of plain values is joined with commas, as for categories. */
function toText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    const items = value.filter((item) => ['string', 'number'].includes(typeof item));
    return items.length > 0 ? items.join(',') : undefined;
  }
  return undefined;
}
