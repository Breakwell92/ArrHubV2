import { z } from 'zod';
import { NonEmptyStringSchema } from '../domain/index.js';

/** A password, key or token. Only ever in a request body: responses carry a has... flag instead. */
export const SecretSchema = z.string().min(1);

/** A path on this server, used as it is: it needs no header, so it works in `src` and `href`. */
export const ServerPathSchema = z.string().startsWith('/api/');

/** The outcome of testing a connection. A failed test is still a successful request. */
export const CheckResultSchema = z.strictObject({
  ok: z.boolean(),
  message: NonEmptyStringSchema.optional(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

/** A query parameter that may be repeated: `?status=wanted&status=missing` matches either. */
export const manyOf = <T extends z.ZodType>(item: T) =>
  z
    .preprocess(
      (value: z.input<T> | z.input<T>[]) => (Array.isArray(value) ? value : [value]),
      z.array(item),
    )
    .optional();

export const queryBoolean = () =>
  z
    .preprocess(
      (value: boolean | 'true' | 'false') =>
        value === 'true' ? true : value === 'false' ? false : value,
      z.boolean(),
    )
    .optional();

/**
 * The query of every route that lists stored things: `page`, `pageSize`, `sort` (a field name, with
 * a leading `-` for descending) and one parameter per filter. Different filters must all match.
 */
export const listQuery = <const Field extends string, Filters extends z.ZodRawShape>(
  sortFields: readonly Field[],
  defaultSort: NoInfer<Field | `-${Field}`>,
  filters: Filters,
) =>
  z
    .strictObject({
      page: z.coerce.number<number>().int().min(1).default(1),
      pageSize: z.coerce.number<number>().int().min(1).max(200).default(50),
      sort: z
        .literal(sortFields.flatMap((field) => [field, `-${field}` as const]))
        .default(defaultSort as never),
    })
    .extend(filters);

/** What every list route answers with. `total` counts all matches, not just this page. */
export const pageOf = <T extends z.ZodType>(item: T) =>
  z.strictObject({ items: z.array(item), total: z.number().int().min(0) });

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Applies a PATCH body to what is stored (RFC 7396): null removes, objects merge, and anything else
 * replaces. Parse the result with the full schema before saving it.
 */
export const mergePatch = (target: unknown, patch: unknown): unknown => {
  if (!isObject(patch)) return patch;
  const result: JsonObject = isObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) Reflect.deleteProperty(result, key);
    else if (value !== undefined) result[key] = mergePatch(result[key], value);
  }
  return result;
};
