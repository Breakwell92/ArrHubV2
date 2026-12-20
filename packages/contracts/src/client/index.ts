import type { z } from 'zod';
import {
  type Problem,
  ProblemSchema,
  type Route,
  type RouteOutput,
  type Routes,
  routes,
  type ServerEvent,
} from '../api/index.js';
import { subscribeToEvents, type SubscribeOptions } from './events.js';

export type { SubscribeOptions };

export interface ClientOptions {
  /** Where the server is, such as `http://192.168.1.10:4848`. Left out in a page it serves. */
  baseUrl?: string | (() => string);
  /** The device token. A function is asked before every request, so signing in needs no new client. */
  token?: string | (() => string | undefined);
  fetch?: typeof fetch;
}

/** An error answer from the server. A server that can't be reached rejects with fetch's own error. */
export class ApiError extends Error {
  override readonly name = 'ApiError';

  constructor(readonly problem: Problem) {
    super(problem.detail ?? problem.title);
  }

  get status(): number {
    return this.problem.status;
  }

  get type(): string {
    return this.problem.type;
  }
}

type Part<Name extends string, Schema> = Schema extends z.ZodType
  ? Partial<z.input<Schema>> extends z.input<Schema>
    ? Partial<Record<Name, z.input<Schema>>>
    : Record<Name, z.input<Schema>>
  : unknown;

/** What a call takes: `params`, `query` and `body`, as far as the route has them. */
export type CallInput<R extends Route> = Part<'params', R['params']> &
  Part<'query', R['query']> &
  Part<'body', R['body']>;

interface CallOptions {
  signal?: AbortSignal;
}

type Call<R extends Route> =
  Partial<CallInput<R>> extends CallInput<R>
    ? (input?: CallInput<R> & CallOptions) => Promise<RouteOutput<R>>
    : (input: CallInput<R> & CallOptions) => Promise<RouteOutput<R>>;

type JsonRoutes<Group> = {
  [
    Name in keyof Group as Group[Name] extends Route
      ? [RouteOutput<Group[Name]>] extends [never]
        ? never
        : Name
      : never
  ]: Group[Name] extends Route ? Call<Group[Name]> : never;
};

export type Client = {
  [Group in Exclude<keyof Routes, 'events'>]: JsonRoutes<Routes[Group]>;
} & {
  /** Follows live events until the returned function is called. */
  subscribe: (onEvent: (event: ServerEvent) => void, options?: SubscribeOptions) => () => void;
  /** Makes a posterUrl, streamUrl or downloadUrl absolute, for `src` and `href`. */
  url: (path: string) => string;
};

interface AnyInput extends CallOptions {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
}

const toProblem = async (response: Response): Promise<Problem> => {
  const parsed = ProblemSchema.loose().safeParse(await response.json().catch(() => undefined));
  if (parsed.success) return parsed.data;
  // Something in between answered, such as a proxy.
  const title = response.statusText || `HTTP ${String(response.status)}`;
  return { type: 'about:blank', title, status: response.status };
};

const toQuery = (query: Record<string, unknown> = {}): string => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) search.append(name, String(item));
    }
  }
  return search.size === 0 ? '' : `?${search.toString()}`;
};

/** A typed client with one function per route, such as `client.library.get({ params })`. */
export const createClient = (options: ClientOptions = {}): Client => {
  const url = (path: string) => {
    const base = typeof options.baseUrl === 'function' ? options.baseUrl() : options.baseUrl;
    return `${base?.replace(/\/+$/, '') ?? ''}${path}`;
  };

  const send = async (path: string, init: RequestInit): Promise<Response> => {
    const token = typeof options.token === 'function' ? options.token() : options.token;
    const headers = new Headers(init.headers);
    if (token !== undefined) headers.set('Authorization', `Bearer ${token}`);
    // Looked up on each call, so a mock that replaces the global fetch later still works.
    const response = await (options.fetch ?? globalThis.fetch)(url(path), { ...init, headers });
    if (!response.ok) throw new ApiError(await toProblem(response));
    return response;
  };

  const call =
    (route: Route) =>
    async ({ params, query, body, signal }: AnyInput = {}): Promise<unknown> => {
      const path = route.path.replace(/:(\w+)/g, (_, name: string) =>
        encodeURIComponent(String(params?.[name])),
      );
      const response = await send(path + toQuery(query), {
        method: route.method,
        ...(signal && { signal }),
        ...(body !== undefined && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
      const text = await response.text();
      return text === '' ? undefined : JSON.parse(text);
    };

  const groups = Object.entries(routes).map(([group, entries]) => [
    group,
    Object.fromEntries(Object.entries<Route>(entries).map(([name, route]) => [name, call(route)])),
  ]);
  return {
    ...(Object.fromEntries(groups) as Client),
    subscribe: (onEvent, subscribeOptions = {}) =>
      subscribeToEvents(send, onEvent, subscribeOptions),
    url,
  };
};
