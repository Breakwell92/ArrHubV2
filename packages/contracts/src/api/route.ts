import type { z } from 'zod';

type ObjectSchema = z.ZodObject<z.ZodRawShape, z.core.$ZodObjectConfig>;

/** A response that isn't plain JSON. `schema` describes each event of an event stream. */
export interface RawBody {
  readonly contentType: string;
  readonly schema?: z.ZodType;
}

/**
 * How a request proves who it is:
 * - `device`: the cookie from signing in, or `Authorization: Bearer <token>`.
 * - `signed`: the URL carries its own short-lived signature, for `<video>` and download links.
 * - `none`: open to anyone who can reach the server.
 */
export type RouteAuth = 'device' | 'signed' | 'none';

/**
 * Who may use a route, besides admins: a `member`, or `anyone` at all, without signing in.
 * A route that doesn't say is for admins only. On the family entrance it is there only for a person
 * who signed in as an admin: everyone else gets the answer of a route that doesn't exist.
 */
export type RouteAccess = 'anyone' | 'member';

/**
 * One API route. The server, client, mock and OpenAPI document all derive from it.
 *
 * Paths use `:name` parameters, as Fastify and MSW do. `null` is an empty response.
 * `errors` lists the statuses a caller should expect beyond the ones `errorStatuses` adds.
 */
export interface Route {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: `/api/${string}`;
  readonly summary: string;
  readonly auth: RouteAuth;
  readonly access?: RouteAccess;
  readonly params?: ObjectSchema;
  readonly query?: ObjectSchema;
  readonly body?: z.ZodType;
  readonly responses: Readonly<Record<number, z.ZodType | RawBody | null>>;
  readonly errors?: readonly number[];
}

export const defineRoute = <const R extends Route>(route: R): R => route;

/** Every status a route can fail with. Each one has a problem details body. */
export const errorStatuses = (route: Route): number[] => {
  const statuses = new Set(route.errors);
  if (route.params ?? route.query ?? route.body) statuses.add(400);
  if (route.auth !== 'none') statuses.add(401);
  if (route.auth === 'device' && route.access === undefined) statuses.add(403);
  statuses.add(500);
  return [...statuses].sort((left, right) => left - right);
};

type Parsed<T> = T extends z.ZodType ? z.output<T> : undefined;

/** A request after validation, as a route handler sees it. */
export interface RouteInput<R extends Route> {
  params: Parsed<R['params']>;
  query: Parsed<R['query']>;
  body: Parsed<R['body']>;
}

/** The JSON a route answers with: undefined when empty, never when it isn't JSON. */
export type RouteOutput<R extends Route> = {
  [Status in keyof R['responses']]: R['responses'][Status] extends z.ZodType
    ? z.output<R['responses'][Status]>
    : R['responses'][Status] extends null
      ? undefined
      : never;
}[keyof R['responses']];
