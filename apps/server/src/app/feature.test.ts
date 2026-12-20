import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadFeatures } from './feature.js';

describe('loadFeatures', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'arrhub-features-'));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true });
  });
  const write = (path: string, contents: string) => {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), contents);
  };

  it('loads the index of each folder, and nothing next to it', async () => {
    write('queue/index.ts', 'export default () => {};');
    write('queue/index.test.ts', 'throw new Error("a test was loaded");');
    write('queue/index.d.ts', 'throw new Error("types were loaded");');
    write('library/index.ts', 'export default () => {};');
    write('notes.ts', 'throw new Error("a loose file was loaded");');
    expect([...(await loadFeatures(folder)).keys()]).toEqual(['library', 'queue']);
  });

  it('refuses a folder it can not load, rather than leaving it out', async () => {
    write('queue/Queue.ts', '');
    await expect(loadFeatures(folder)).rejects.toThrow('The feature folder queue has no index.ts');
    write('queue/index.ts', 'export const feature = 1;');
    await expect(loadFeatures(folder)).rejects.toThrow('The feature queue has no default export');
  });
});
