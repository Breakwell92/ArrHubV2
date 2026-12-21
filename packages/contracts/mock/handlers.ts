import { problemTypes, type Problem, type Route, routes } from '@arrhub/contracts';
import { http, type HttpHandler, HttpResponse } from 'msw';
import { z } from 'zod';
import { fail, ProblemError } from './problem.js';
import { createRouteHandlers } from './routes.js';
import type { MockRouteOptions } from './routes.js';
import type { MockState } from './seed.js';
import type { Simulation } from './simulation.js';

const problemResponse = (problem: Problem) =>
  new HttpResponse(JSON.stringify(problem), {
    status: problem.status,
    headers: { 'Content-Type': 'application/problem+json' },
  });

/** Repeated parameters become an array, as in Fastify. */
const readQuery = (url: string) => {
  const { searchParams } = new URL(url);
  return Object.fromEntries(
    [...new Set(searchParams.keys())].map((name) => {
      const values = searchParams.getAll(name);
      return [name, values.length > 1 ? values : values[0]];
    }),
  );
};

const parsePart = (name: string, schema: z.ZodType | undefined, value: unknown) => {
  if (!schema) return undefined;
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors: parsed.error.issues.map(({ path, message }) => ({
      path: [name, ...path].join('.'),
      message,
    })),
  });
};

const methods = {
  GET: http.get,
  POST: http.post,
  PUT: http.put,
  PATCH: http.patch,
  DELETE: http.delete,
};

export const createHandlers = (
  state: MockState,
  simulation: Simulation,
  requireAuth: boolean,
  options: MockRouteOptions = {},
): HttpHandler[] => {
  const handlers = createRouteHandlers(state, simulation, options) as unknown as Record<
    string,
    Record<string, (input: object, request: Request) => unknown>
  >;
  return Object.entries(routes).flatMap(([group, entries]) =>
    Object.entries<Route>(entries).map(([name, route]) =>
      methods[route.method](`*${route.path}`, async ({ request, params: matched }) => {
        // MSW names what the leading * matched '0'.
        const params = Object.fromEntries(Object.entries(matched).filter(([key]) => key !== '0'));
        try {
          const signedIn = /^Bearer .+/.test(request.headers.get('authorization') ?? '');
          if (requireAuth && route.auth === 'device' && !signedIn) fail(401, 'Sign in first');
          const input = {
            params: parsePart('params', route.params, params),
            query: parsePart('query', route.query, readQuery(request.url)),
            body: parsePart(
              'body',
              route.body,
              route.body && (await request.json().catch(() => undefined)),
            ),
          };
          const output = handlers[group]?.[name]?.(input, request);
          if (output instanceof Response) return output;
          const [[status, schema] = ['500', null]] = Object.entries(route.responses);
          if (!(schema instanceof z.ZodType)) {
            return new HttpResponse(null, { status: Number(status) });
          }
          // Keeps the mock honest: it can't answer anything the contract doesn't allow.
          return HttpResponse.json(schema.parse(output) as object, { status: Number(status) });
        } catch (error) {
          if (error instanceof ProblemError) return problemResponse(error.problem);
          const detail = error instanceof Error ? error.message : String(error);
          return problemResponse({ type: 'about:blank', title: 'Mock error', status: 500, detail });
        }
      }),
    ),
  );
};
