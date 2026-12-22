import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkTool, loadTools } from './load.js';
import { defineTool, jsonReply } from './tool.js';
import type { ToolSource } from './tool.js';

const tool = (name: string, sources: readonly string[] = ['arrhub']) =>
  defineTool({
    name,
    description: 'A tool.',
    sources: sources as ToolSource[],
    run: () => jsonReply({}),
  });

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

/** A tools folder with files that import the real defineTool. */
const folderWith = async (files: Record<string, string>) => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-mcp-tools-'));
  folders.push(folder);
  const registry = pathToFileURL(join(import.meta.dirname, 'tool.ts')).href;
  for (const [name, body] of Object.entries(files)) {
    await writeFile(join(folder, name), `import { defineTool } from '${registry}';\n${body}\n`);
  }
  return folder;
};

const toolFile = (name: string, sources = "['arrhub']") =>
  `export default defineTool({ name: '${name}', description: 'x', sources: ${sources}, run: () => ({ content: [] }) });`;

describe('loadTools', () => {
  it('loads every tool file in the folder, in name order, without a list', async () => {
    const folder = await folderWith({
      'list_b.ts': toolFile('list_b'),
      'get_a.ts': toolFile('get_a'),
      'get_a.test.ts': 'throw new Error("tests are not tools");',
      'notes.md': 'not code',
    });
    expect((await loadTools(folder)).map(({ name }) => name)).toEqual(['get_a', 'list_b']);
  });

  it('loads the real tools folder', async () => {
    expect((await loadTools()).map(({ name }) => name)).toContain('get_status');
  });

  it('is empty when there is no folder', async () => {
    expect(await loadTools(join(tmpdir(), 'arrhub-no-such-folder'))).toEqual([]);
  });

  it('refuses a file without a tool, or with a tool of another name', async () => {
    await expect(loadTools(await folderWith({ 'a.ts': 'export default 1;' }))).rejects.toThrow(
      /a\.ts has no default export made with defineTool/,
    );
    await expect(loadTools(await folderWith({ 'a.ts': toolFile('b') }))).rejects.toThrow(
      /file of the same name/,
    );
  });

  it('refuses a tool that uses TMDB', async () => {
    const folder = await folderWith({ 'find.ts': toolFile('find', "['user', 'tmdb']") });
    await expect(loadTools(folder)).rejects.toThrow(/uses tmdb, which no tool may use/);
  });

  it('refuses a tool that uses IGDB', async () => {
    const folder = await folderWith({ 'game.ts': toolFile('game', "['user', 'igdb']") });
    await expect(loadTools(folder)).rejects.toThrow(/uses igdb, which no tool may use/);
  });
});

describe('checkTool', () => {
  it('needs a snake case name and at least one allowed source', () => {
    expect(() => {
      checkTool(tool('get_library'));
    }).not.toThrow();
    expect(() => {
      checkTool(tool('getLibrary'));
    }).toThrow(/lower case name/);
    expect(() => {
      checkTool(tool('get_library', []));
    }).toThrow(/where its answer comes from/);
    expect(() => {
      checkTool(tool('get_library', ['themoviedb']));
    }).toThrow(/uses themoviedb/);
  });
});
