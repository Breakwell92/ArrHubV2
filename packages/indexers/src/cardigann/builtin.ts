import { readdir, readFile } from 'node:fs/promises';
import { parseDefinition, type CardigannDefinition } from './definition.js';

// The definitions folder sits beside src and dist, so this works from either.
const folder = new URL('../../definitions/', import.meta.url);

/** The definitions that ship with ArrHub, by id. */
export async function builtInDefinitions(): Promise<Map<string, CardigannDefinition>> {
  const names = (await readdir(folder)).filter((name) => name.endsWith('.yml')).sort();
  const definitions = new Map<string, CardigannDefinition>();
  for (const name of names) {
    const definition = parseDefinition(await readFile(new URL(name, folder), 'utf8'));
    definitions.set(definition.id, definition);
  }
  return definitions;
}
