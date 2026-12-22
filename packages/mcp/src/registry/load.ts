import { readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findOutputProblem } from './output.js';
import { isTool, toolSources } from './tool.js';
import type { Tool } from './tool.js';

// .ts when run from source, and .js once built.
const extension = extname(import.meta.filename);

/** The folder each tool ticket adds its file to, from src and from dist alike. */
export const toolsFolder = join(import.meta.dirname, '../tools');

const toolFile = (name: string) =>
  name.endsWith(extension) && !name.endsWith(`.d${extension}`) && !/\.test\.[cm]?[jt]s$/.test(name);

/** Refuses a tool that breaks the rules, so a mistake stops the server rather than leaks. */
export const checkTool = (tool: Tool, file?: string): void => {
  const where = file === undefined ? tool.name : `${tool.name} in ${file}`;
  if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(tool.name)) {
    throw new Error(`The MCP tool ${where} needs a lower case name with _ between words`);
  }
  if (file !== undefined && basename(file, extension) !== tool.name) {
    throw new Error(`The MCP tool ${where} must be in a file of the same name`);
  }
  if (tool.sources.length === 0) {
    throw new Error(`The MCP tool ${where} must say where its answer comes from`);
  }
  for (const source of tool.sources) {
    if (!(toolSources as readonly string[]).includes(source)) {
      // TMDB and IGDB above all: their data must never reach a model.
      throw new Error(`The MCP tool ${where} uses ${source}, which no tool may use`);
    }
  }
  if (tool.sources.includes('tmdb-handles')) {
    if (tool.output === undefined) {
      throw new Error(`The MCP tool ${where} uses tmdb-handles, so it must declare its output`);
    }
    const problem = findOutputProblem(tool.output);
    if (problem !== undefined) {
      throw new Error(
        `The MCP tool ${where} uses tmdb-handles, but its output is unsafe: ${problem}`,
      );
    }
  }
};

/**
 * Loads every tool in `folder`, in name order, so adding a tool changes no shared file. Each file
 * exports a tool made with `defineTool` as its default.
 */
export const loadTools = async (folder = toolsFolder): Promise<Tool[]> => {
  const entries = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  });
  const files = entries
    .filter((entry) => entry.isFile() && toolFile(entry.name))
    .map(({ name }) => name)
    .sort();
  const tools: Tool[] = [];
  for (const file of files) {
    const module = (await import(pathToFileURL(join(folder, file)).href)) as { default?: unknown };
    if (!isTool(module.default)) {
      throw new Error(`The MCP tool file ${file} has no default export made with defineTool`);
    }
    checkTool(module.default, file);
    tools.push(module.default);
  }
  return tools;
};
