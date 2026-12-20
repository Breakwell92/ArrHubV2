import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ReleaseCaseSchema, type ReleaseCase } from './release-case.js';

// The same depth from src/testing and dist/testing.
const FIXTURES = fileURLToPath(new URL('../../../../fixtures/releases/', import.meta.url));

export interface ReleaseCaseFilter {
  mediaType?: ReleaseCase['mediaType'] | readonly ReleaseCase['mediaType'][];
  /** A case must have every tag given. */
  tag?: string | readonly string[];
  /** Where the `.jsonl` files are. Defaults to `fixtures/releases`. */
  directory?: string;
}

/** Reads the golden release names. For tests only: it reads from the repository. */
export function loadReleaseCases(filter: ReleaseCaseFilter = {}): ReleaseCase[] {
  const directory = filter.directory ?? FIXTURES;
  const mediaTypes = filter.mediaType === undefined ? undefined : [filter.mediaType].flat();
  const tags = filter.tag === undefined ? [] : [filter.tag].flat();

  const files = readdirSync(directory)
    .filter((file) => file.endsWith('.jsonl'))
    .sort();
  if (files.length === 0) throw new Error(`no .jsonl files in ${directory}`);

  return files
    .flatMap((file) => readCases(join(directory, file)))
    .filter(
      (entry) =>
        (mediaTypes === undefined || mediaTypes.includes(entry.mediaType)) &&
        tags.every((tag) => entry.tags.includes(tag)),
    );
}

function readCases(path: string): ReleaseCase[] {
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .flatMap((line, index) =>
      line.trim() === '' ? [] : [parseCase(line, `${path}:${String(index + 1)}`)],
    );
}

function parseCase(line: string, where: string): ReleaseCase {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch (cause) {
    throw new Error(`${where} is not valid JSON`, { cause });
  }
  const result = ReleaseCaseSchema.safeParse(value);
  if (result.success) return result.data;
  throw new Error(`${where} is not a valid release case\n${z.prettifyError(result.error)}`, {
    cause: result.error,
  });
}
