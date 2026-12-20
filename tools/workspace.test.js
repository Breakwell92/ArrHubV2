import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = `${import.meta.dirname}/..`;
const read = (/** @type {string} */ path) => readFileSync(`${root}/${path}`, 'utf8');
const folders = ['apps', 'packages'].flatMap((group) =>
  readdirSync(`${root}/${group}`).map((folder) => `${group}/${folder}`),
);

describe('workspace', () => {
  it.each(folders)('%s follows the package conventions', (folder) => {
    const manifest = JSON.parse(read(`${folder}/package.json`));
    expect(manifest.name).toBe(`@arrhub/${folder.split('/')[1]}`);
    expect(manifest).toMatchObject({ private: true, type: 'module', license: 'GPL-3.0-only' });
    expect(Object.keys(manifest.scripts)).toEqual(
      expect.arrayContaining(['build', 'typecheck', 'test']),
    );
  });

  it('pins one Node version everywhere', () => {
    const { devEngines } = JSON.parse(read('package.json'));
    expect(read('.node-version').trim()).toBe(devEngines.runtime.version);
  });
});
