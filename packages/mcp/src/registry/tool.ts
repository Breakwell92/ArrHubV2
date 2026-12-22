import type { Client } from '@arrhub/contracts/client';
import type {
  CallToolResult,
  InputRequiredResult,
  ServerContext,
  ToolAnnotations,
} from '@modelcontextprotocol/server';
import type { z } from 'zod';

/**
 * Where a tool's answer comes from. TMDB and IGDB are not on the list and never will be: TMDB's
 * terms forbid AI use, and IGDB's (the Twitch Developer Services Agreement) forbid sharing its data
 * with third parties, so nothing from either may reach a model (see CLAUDE.md and the README).
 */
export const toolSources = [
  // ArrHub's own state that no metadata provider gave: ids, settings, queue, health, versions.
  'arrhub',
  'release-names',
  'indexers',
  'files',
  'download-client',
  'anilist',
  'tvdb',
  // MusicBrainz's core data is CC0. Not its cover art, which the Cover Art Archive holds for others.
  'musicbrainz',
  // What the user typed or chose.
  'user',
  // TMDB results the server keeps, which the model sees only as opaque candidate handles. Not
  // TMDB's data: a tool with this source must declare an `output` shape with no field TMDB could
  // fill, and every answer must fit it (see registry/output.ts).
  'tmdb-handles',
] as const;
export type ToolSource = (typeof toolSources)[number];

/** What a tool answers with: a result, or a request for input such as a confirmation. */
export type ToolReply = CallToolResult | InputRequiredResult;

export interface ToolContext {
  /** The V2 API, called in process with full rights. Tools are a thin layer over it. */
  api: Client;
  /** The MCP request, for `inputResponses`, the abort signal and the like. */
  mcp: ServerContext;
}

export interface ToolDefinition<Input extends z.ZodObject = z.ZodObject> {
  /** Lower case words joined by `_`, the same as the file name. */
  name: string;
  title?: string;
  /** What the model reads to decide when to use it. */
  description: string;
  input?: Input;
  /** Every source the answer's data comes from. Checked when the tool is loaded. */
  sources: readonly ToolSource[];
  /**
   * The shape of a successful answer's structured content. Needed with `tmdb-handles`, and then
   * checked when the tool is loaded and against every answer.
   */
  output?: z.ZodType;
  annotations?: ToolAnnotations;
  run: (input: z.output<Input>, context: ToolContext) => ToolReply | Promise<ToolReply>;
}

// Symbol.for, so a second copy of this module still knows the tools of the first.
const brand: unique symbol = Symbol.for('@arrhub/mcp tool');

/** A tool as `defineTool` returns it. Each file in `src/tools` exports one as its default. */
export type Tool = ToolDefinition & { readonly [brand]: true };

/** Gives a tool its types. */
export const defineTool = <Input extends z.ZodObject>(tool: ToolDefinition<Input>): Tool =>
  ({ ...tool, [brand]: true }) as unknown as Tool;

export const isTool = (value: unknown): value is Tool =>
  typeof value === 'object' && value !== null && brand in value;

/** A reply with the value as JSON text, and as structured content when it is an object. */
export const jsonReply = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
  ...(typeof value === 'object' && value !== null && { structuredContent: value }),
});

/** A reply that says the tool failed, in words the model can act on. */
export const errorReply = (message: string): CallToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
});
