import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as contracts from '../index.js';
import { loadReleaseCases } from './load-release-cases.js';

const good = {
  id: 'nyaa-1',
  mediaType: 'anime',
  name: '[Group] Show - 01 [Dual Audio]',
  expected: { title: 'Show', absoluteEpisodes: [1] },
  tags: ['dub'],
  source: {
    kind: 'listing',
    site: 'nyaa',
    url: 'https://nyaa.si/view/1',
    retrieved: '2026-12-20',
  },
};

describe('loadReleaseCases', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'arrhub-cases-'));
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const write = (file: string, ...lines: string[]) => {
    writeFileSync(join(directory, file), lines.join('\n'));
  };

  it('filters by media type and by tag', () => {
    write(
      'all.jsonl',
      JSON.stringify(good),
      JSON.stringify({ ...good, id: 'nyaa-2', tags: ['dub', 'movie'] }),
      JSON.stringify({ ...good, id: 'nyaa-3', mediaType: 'film' }),
      '',
    );
    const ids = (filter: Parameters<typeof loadReleaseCases>[0]) =>
      loadReleaseCases({ ...filter, directory }).map((entry) => entry.id);

    expect(ids({})).toEqual(['nyaa-1', 'nyaa-2', 'nyaa-3']);
    expect(ids({ mediaType: 'anime' })).toEqual(['nyaa-1', 'nyaa-2']);
    expect(ids({ mediaType: ['film', 'series'] })).toEqual(['nyaa-3']);
    expect(ids({ tag: ['dub', 'movie'] })).toEqual(['nyaa-2']);
  });

  it('reads files with Windows line endings', () => {
    writeFileSync(join(directory, 'all.jsonl'), `${JSON.stringify(good)}\r\n`);
    expect(loadReleaseCases({ directory })).toHaveLength(1);
  });

  it('names the file and line of a case that breaks the schema', () => {
    write('bad.jsonl', JSON.stringify(good), '', JSON.stringify({ ...good, mediaType: 'music' }));
    expect(() => loadReleaseCases({ directory })).toThrow(
      /bad\.jsonl:3 is not a valid release case[\s\S]*mediaType/,
    );
  });

  it('names the file and line of a case that is not JSON', () => {
    write('bad.jsonl', JSON.stringify(good), '{');
    expect(() => loadReleaseCases({ directory })).toThrow(/bad\.jsonl:2 is not valid JSON/);
  });

  it('rejects a misspelt field and a case that labels nothing', () => {
    write('bad.jsonl', JSON.stringify({ ...good, expected: { tittle: 'Show' } }));
    expect(() => loadReleaseCases({ directory })).toThrow(/bad\.jsonl:1/);
    write('bad.jsonl', JSON.stringify({ ...good, expected: {} }));
    expect(() => loadReleaseCases({ directory })).toThrow(/labels nothing/);
  });

  it('fails when there is nothing to load', () => {
    expect(() => loadReleaseCases({ directory })).toThrow(/no \.jsonl files/);
  });

  it('is not reachable from the main entry', () => {
    expect(Object.keys(contracts)).not.toContain('loadReleaseCases');
    expect(Object.keys(contracts)).not.toContain('ReleaseCaseSchema');
  });
});
