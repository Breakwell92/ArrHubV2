import { z } from 'zod';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

// Constraints that structured output rejects or ignores. The answer is still checked against the
// zod schema, so dropping them loses nothing.
const dropped = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'maxItems',
  'pattern',
  'not',
  'uniqueItems',
]);
const formats = new Set([
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
]);

const isObject = (value: Json): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const maps = new Set(['properties', '$defs', 'definitions']);

const mapValues = (map: { [key: string]: Json }): Json =>
  Object.fromEntries(Object.entries(map).map(([name, value]) => [name, simplify(value)]));

const simplify = (node: Json): Json => {
  if (Array.isArray(node)) return node.map(simplify);
  if (!isObject(node)) return node;
  const result: { [key: string]: Json } = {};
  for (const [key, value] of Object.entries(node)) {
    if (dropped.has(key)) continue;
    if (key === 'format' && !(typeof value === 'string' && formats.has(value))) continue;
    if (key === 'minItems') result[key] = typeof value === 'number' && value > 0 ? 1 : 0;
    else if (key === 'oneOf') result.anyOf = simplify(value);
    // Keys in these are names, not keywords.
    else if (maps.has(key) && isObject(value)) result[key] = mapValues(value);
    // Every object lists its keys. A record's open keys can't be described.
    else if (key === 'additionalProperties') result[key] = false;
    else result[key] = simplify(value);
  }
  if (result.type === 'object') result.additionalProperties = false;
  return result;
};

/**
 * The JSON schema sent with a request, in the subset that OpenAI's and Anthropic's structured
 * output accept: every object closed, and no numeric, length or pattern limits.
 */
export const toJsonSchema = (schema: z.ZodType): Record<string, Json> => {
  const json = z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }) as Json;
  const simple = simplify(json);
  return isObject(simple) ? simple : {};
};

/**
 * Reads the JSON in a model's answer. Local models may think aloud in <think> tags, or wrap the
 * JSON in a code fence, when the server doesn't hold them to the schema.
 */
export const readJson = (text: string): unknown => {
  let body = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(body);
  if (fenced?.[1] !== undefined) body = fenced[1].trim();
  const start = body.search(/[[{]/);
  if (start > 0) body = body.slice(start);
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  if (end >= 0) body = body.slice(0, end + 1);
  return JSON.parse(body) as unknown;
};
