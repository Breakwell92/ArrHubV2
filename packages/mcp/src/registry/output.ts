import type { z } from 'zod';
import { tmdbKeys } from './tmdb-guard.js';

/*
 * The checks for a tool that uses `tmdb-handles`: TMDB results that the server keeps, which the
 * model sees only as opaque candidate handles. Such a tool must declare its answer's shape in
 * `output`, and the shape must be closed and free of anything TMDB could fill:
 *
 * - Every object is strict, so no field the schema doesn't name can be sent.
 * - No key is one the TMDB guard looks for, or one that names a title or its ids.
 * - An object with a `handle` holds nothing but the handle, the media type, the library state and
 *   the ArrHub title id: a handle's title has no name, year or id the model could see.
 *
 * Each answer is then checked against the shape before it is sent (see `checkOutput`).
 */

/** Keys an answer of a `tmdb-handles` tool may never have, beyond the TMDB guard's own. */
const titleKeys = [
  'title',
  'titles',
  'originalTitle',
  'releaseDate',
  'externalIds',
  'ids',
  'imdb',
  'imdbId',
  'tvdb',
  'tvdbId',
  'tmdbUrl',
  'image',
  'images',
  'poster',
  'backdrop',
  'rating',
  'genres',
  'runtime',
  'originalLanguage',
].map((key) => key.toLowerCase());

/** The only keys an object with a candidate handle may have. */
export const handleKeys = ['handle', 'type', 'mediaType', 'state', 'titleId'] as const;

interface Def {
  type: string;
  shape?: Record<string, z.ZodType>;
  catchall?: z.ZodType;
  element?: z.ZodType;
  options?: z.ZodType[];
  innerType?: z.ZodType;
}

const defOf = (schema: z.ZodType) => (schema as unknown as { _zod: { def: Def } })._zod.def;

/** Leaf types that hold one value and no keys. */
const leaves = new Set(['string', 'number', 'boolean', 'literal', 'enum', 'null']);
/** Types that wrap one other. */
const wrappers = new Set(['optional', 'nullable', 'default', 'readonly', 'nonoptional']);

/**
 * The first problem with a `tmdb-handles` tool's output shape, such as `items.0.title is a title
 * field`, or undefined when it is sound.
 */
export const findOutputProblem = (schema: z.ZodType, path = '(answer)'): string | undefined => {
  const def = defOf(schema);
  if (leaves.has(def.type)) return undefined;
  if (wrappers.has(def.type) && def.innerType) return findOutputProblem(def.innerType, path);
  if (def.type === 'array' && def.element) return findOutputProblem(def.element, `${path}[]`);
  if (def.type === 'union' && def.options) {
    for (const option of def.options) {
      const problem = findOutputProblem(option, path);
      if (problem !== undefined) return problem;
    }
    return undefined;
  }
  if (def.type === 'object' && def.shape) {
    if (def.catchall === undefined || defOf(def.catchall).type !== 'never') {
      return `${path} is not a strict object`;
    }
    const keys = Object.keys(def.shape);
    if (keys.includes('handle')) {
      const extra = keys.find((key) => !(handleKeys as readonly string[]).includes(key));
      if (extra !== undefined) return `${path}.${extra} is beside a candidate handle`;
    }
    for (const [key, item] of Object.entries(def.shape)) {
      const lower = key.toLowerCase();
      if (tmdbKeys.has(lower) || titleKeys.includes(lower)) {
        return `${path}.${key} is a field TMDB could fill`;
      }
      const problem = findOutputProblem(item, `${path}.${key}`);
      if (problem !== undefined) return problem;
    }
    return undefined;
  }
  return `${path} is a ${def.type}, which can't be checked`;
};

/**
 * Whether a reply of a tool with an `output` shape fits it. A successful reply must have
 * structured content that parses with the shape as it is, and text that is that content as JSON
 * and nothing else. An error reply is the tool's own words, checked by the TMDB guard as any
 * other answer is. Answers a problem, or undefined when the reply fits.
 */
export const checkOutput = (output: z.ZodType, reply: unknown): string | undefined => {
  const result = reply as {
    isError?: boolean;
    content?: { type: string; text?: string }[];
    structuredContent?: unknown;
  };
  if (result.isError === true) return undefined;
  if (result.structuredContent === undefined) return 'the answer has no structured content';
  const parsed = output.safeParse(result.structuredContent);
  if (!parsed.success) return 'the answer does not fit the output shape';
  const text = JSON.stringify(result.structuredContent);
  if (JSON.stringify(parsed.data) !== text) return 'the answer is not exactly its output shape';
  const content = result.content ?? [];
  if (content.length !== 1 || content[0]?.type !== 'text' || content[0].text !== text) {
    return 'the answer has text beside its structured content';
  }
  return undefined;
};
