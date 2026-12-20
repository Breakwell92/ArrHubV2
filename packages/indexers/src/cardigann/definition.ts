import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { readCategories, type SiteCategory } from './categories.js';
import { DefinitionError } from './errors.js';
import { compileFilters, type Filter } from './filters.js';
import { checkSelector } from './selectors.js';
import { template } from './template.js';

const scalar = z.union([z.string(), z.number(), z.boolean()]).transform(String);
const filterSchema = z.object({ name: z.string(), args: z.unknown().optional() });

// Keys this engine doesn't run. A definition with any of them is refused rather than half run.
const unsupported = (keys: readonly string[]) =>
  Object.fromEntries(
    keys.map((key) => [key, z.never({ error: `${key} is not supported` }).optional()]),
  );

const fieldSchema = z.looseObject({
  selector: z.string().optional(),
  text: scalar.optional(),
  attribute: z.string().optional(),
  optional: z.boolean().optional(),
  default: scalar.optional(),
  filters: z.array(filterSchema).optional(),
  case: z.record(z.string(), scalar).optional(),
  ...unsupported(['remove']),
});

const pathSchema = z.looseObject({
  path: z.string(),
  method: z.enum(['get', 'post']).optional(),
  inputs: z.record(z.string(), scalar).optional(),
  inheritinputs: z.boolean().optional(),
  categories: z.array(scalar).optional(),
  response: z.object({ type: z.enum(['html', 'json', 'xml']).optional() }).optional(),
  // ArrHub's own: a JSON body for a POST, as a template. Values in it are escaped for JSON.
  body: z.string().optional(),
  ...unsupported(['followredirect', 'queryseparator']),
});

const settingSchema = z.object({
  name: z.string(),
  type: z.string(),
  label: z.string().optional(),
  default: scalar.optional(),
  options: z.record(z.string(), scalar).optional(),
});

const modeSchema = z.array(z.string()).optional();

const definitionSchema = z.looseObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  description: z.string().optional(),
  language: z.string().optional(),
  type: z.literal('public', { error: 'only public sites are supported' }),
  links: z.array(z.url({ protocol: /^https?$/ })).min(1),
  requestDelay: z.number().min(0).optional(),
  caps: z.object({
    categories: z.record(z.string(), z.string()).optional(),
    categorymappings: z
      .array(
        z.object({
          id: scalar,
          cat: z.string(),
          desc: z.string().optional(),
          platforms: z.array(z.string()).optional(),
        }),
      )
      .optional(),
    modes: z.object({
      search: modeSchema,
      'tv-search': modeSchema,
      'movie-search': modeSchema,
      'music-search': modeSchema,
      'book-search': modeSchema,
    }),
    allowtvsearchimdb: z.boolean().optional(),
    allowrawsearch: z.boolean().optional(),
  }),
  settings: z.array(settingSchema).optional(),
  search: z.looseObject({
    path: z.string().optional(),
    paths: z.array(pathSchema).optional(),
    inputs: z.record(z.string(), scalar).optional(),
    keywordsfilters: z.array(filterSchema).optional(),
    rows: z.looseObject({
      selector: z.string(),
      attribute: z.string().optional(),
      multiple: z.boolean().optional(),
      missingAttributeEqualsNoResults: z.boolean().optional(),
      count: z.object({ selector: z.string() }).optional(),
      ...unsupported(['after', 'remove', 'dateheaders', 'filters']),
    }),
    fields: z.record(z.string(), fieldSchema),
    ...unsupported(['headers', 'error', 'preprocessingfilters']),
  }),
  ...unsupported(['login', 'download', 'certificates']),
});

export interface FieldDefinition {
  name: string;
  selector?: string | undefined;
  text?: string | undefined;
  attribute?: string | undefined;
  optional: boolean;
  default?: string | undefined;
  filters: Filter[];
  case?: Readonly<Record<string, string>> | undefined;
}

export interface PathDefinition {
  path: string;
  method: 'get' | 'post';
  inputs: Readonly<Record<string, string>>;
  inheritInputs: boolean;
  /** The site's category ids this path is for. Empty for all. */
  categories: readonly string[];
  response: 'html' | 'json' | 'xml';
  body?: string | undefined;
}

export interface Setting {
  name: string;
  type: 'text' | 'checkbox' | 'select';
  default: string | boolean;
  options?: readonly string[] | undefined;
}

export type SearchMode = 'search' | 'tv-search' | 'movie-search';

/** A definition, checked and compiled. Make one with `parseDefinition`. */
export interface CardigannDefinition {
  id: string;
  name: string;
  description: string | undefined;
  language: string | undefined;
  links: readonly string[];
  /** The least time between requests, from `requestDelay`. */
  requestDelayMs: number;
  categories: readonly SiteCategory[];
  /** The parameters each kind of search takes. */
  modes: Readonly<Partial<Record<SearchMode, ReadonlySet<string>>>>;
  allowTvSearchImdb: boolean;
  settings: readonly Setting[];
  search: {
    paths: readonly PathDefinition[];
    inputs: Readonly<Record<string, string>>;
    keywordsFilters: readonly Filter[];
    rows: {
      selector: string;
      attribute?: string | undefined;
      multiple: boolean;
      missingAttributeEqualsNoResults: boolean;
      count?: string | undefined;
    };
    fields: readonly FieldDefinition[];
  };
}

/**
 * Reads a definition in Cardigann's YAML format, for a public site. Throws a `DefinitionError`
 * when it uses something this engine doesn't support, so it never runs half understood.
 */
export function parseDefinition(text: string): CardigannDefinition {
  let raw: unknown;
  try {
    raw = parseYaml(text, { schema: 'core', uniqueKeys: true, maxAliasCount: 0 });
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : '';
    throw new DefinitionError(`the definition is not valid YAML: ${reason ?? ''}`);
  }
  const parsed = definitionSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join('.') ?? '';
    throw new DefinitionError(`the definition is not valid at ${where}: ${issue?.message ?? ''}`);
  }
  const definition = parsed.data;
  try {
    return compile(definition);
  } catch (error) {
    if (error instanceof DefinitionError) {
      throw new DefinitionError(`${definition.id}: ${error.message}`);
    }
    throw error;
  }
}

function compile(definition: z.infer<typeof definitionSchema>): CardigannDefinition {
  const { caps, search } = definition;
  const mappings = [
    ...Object.entries(caps.categories ?? {}).map(([id, cat]) => ({ id, cat })),
    ...(caps.categorymappings ?? []),
  ];
  const paths = search.paths ?? (search.path ? [{ path: search.path }] : []);
  if (paths.length === 0) throw new DefinitionError('the search has no path');

  const templates = [
    search.rows.selector,
    ...paths.flatMap((path) => [path.path, ...Object.values(path.inputs ?? {}), path.body ?? '']),
    ...Object.values(search.inputs ?? {}),
  ];
  for (const source of templates) template(source);

  // Selectors with no template in them are checked now. JSON paths need no check.
  const markup = paths
    .map(({ response }) => response?.type ?? 'html')
    .filter((type) => type !== 'json');
  const selectors = [
    search.rows.selector,
    ...Object.values(search.fields).flatMap(({ selector, case: cases }) => [
      selector ?? '',
      ...Object.keys(cases ?? {}).filter((key) => key !== '*'),
    ]),
  ].filter((selector) => selector !== '' && !selector.includes('{{'));
  for (const type of new Set(markup)) {
    for (const selector of selectors) checkSelector(selector, type === 'xml');
  }

  const modes: Partial<Record<SearchMode, ReadonlySet<string>>> = {};
  for (const mode of ['search', 'tv-search', 'movie-search'] as const) {
    const parameters = caps.modes[mode];
    if (parameters) modes[mode] = new Set(parameters.map((name) => name.toLowerCase()));
  }
  if (!modes.search) throw new DefinitionError('the definition has no plain search');

  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
    language: definition.language,
    links: definition.links.map((link) => (link.endsWith('/') ? link : `${link}/`)),
    requestDelayMs: Math.round((definition.requestDelay ?? 0) * 1000),
    categories: readCategories(mappings),
    modes,
    allowTvSearchImdb: caps.allowtvsearchimdb ?? false,
    settings: (definition.settings ?? []).flatMap(readSetting),
    search: {
      paths: paths.map((path) => readPath(path)),
      inputs: search.inputs ?? {},
      keywordsFilters: compileFilters(search.keywordsfilters),
      rows: {
        selector: search.rows.selector,
        attribute: search.rows.attribute,
        multiple: search.rows.multiple ?? false,
        missingAttributeEqualsNoResults: search.rows.missingAttributeEqualsNoResults ?? false,
        count: search.rows.count?.selector,
      },
      fields: Object.entries(search.fields).map(([name, field]) => readField(name, field)),
    },
  };
}

function readPath(path: z.infer<typeof pathSchema>): PathDefinition {
  const method = path.method ?? 'get';
  if (path.body !== undefined && method !== 'post') {
    throw new DefinitionError('a body needs method: post');
  }
  return {
    path: path.path,
    method,
    inputs: path.inputs ?? {},
    inheritInputs: path.inheritinputs ?? true,
    categories: path.categories ?? [],
    response: path.response?.type ?? 'html',
    body: path.body,
  };
}

function readField(name: string, field: z.infer<typeof fieldSchema>): FieldDefinition {
  if ((field.selector === undefined) === (field.text === undefined)) {
    throw new DefinitionError(`the field ${name} needs a selector or a text, not both`);
  }
  for (const source of [field.selector, field.text, field.default]) {
    if (source !== undefined) template(source);
  }
  return {
    name,
    selector: field.selector,
    text: field.text,
    attribute: field.attribute,
    optional: field.optional ?? false,
    default: field.default,
    filters: compileFilters(field.filters),
    case: field.case,
  };
}

function readSetting(setting: z.infer<typeof settingSchema>): Setting[] {
  const { name, type } = setting;
  // Notes for the user, such as info_flaresolverr.
  if (type.startsWith('info')) return [];
  if (type === 'checkbox') {
    return [{ name, type, default: ['true', 'True'].includes(setting.default ?? '') }];
  }
  if (type === 'text') return [{ name, type, default: setting.default ?? '' }];
  if (type === 'select') {
    const options = Object.keys(setting.options ?? {});
    const fallback = setting.default ?? options[0] ?? '';
    if (!options.includes(fallback)) {
      throw new DefinitionError(`the setting ${name} defaults to an option it doesn't have`);
    }
    return [{ name, type, default: fallback, options }];
  }
  // Usernames, passwords and cookies: only login-free sites are supported.
  throw new DefinitionError(`the setting ${name} has the type ${type}, which is not supported`);
}
