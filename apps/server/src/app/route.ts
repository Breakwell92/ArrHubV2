import { problemTypes } from '@arrhub/contracts';
import type { Route, RouteAccess, RouteAuth, RouteInput, RouteOutput } from '@arrhub/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ProblemError } from './problem.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Who may call the route. Left out means `device`. */
    auth?: RouteAuth;
    /** Who may use it besides admins. Left out means nobody else, and never from outside. */
    /** `home` keeps a route off the family entrance, even for an admin. */
    access?: RouteAccess | 'home' | undefined;
  }
}

/** The JSON of the contract, nothing for an empty response, or the reply for any other body. */
type RouteResult<R extends Route> = [RouteOutput<R>] extends [never]
  ? FastifyReply
  : RouteOutput<R> extends undefined
    ? // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- it is a return type
      void
    : RouteOutput<R>;

export type RouteHandler<R extends Route> = (
  input: RouteInput<R>,
  request: FastifyRequest,
  reply: FastifyReply,
) => RouteResult<R> | Promise<RouteResult<R>>;

const issuesOf = (name: string, error: z.ZodError) =>
  error.issues.map(({ path, message }) => ({ path: [name, ...path].join('.'), message }));

const parseInput = (route: Route, request: FastifyRequest) => {
  const input: Record<string, unknown> = {};
  const errors: ReturnType<typeof issuesOf> = [];
  for (const name of ['params', 'query', 'body'] as const) {
    const result = route[name]?.safeParse(request[name]);
    if (result?.success) input[name] = result.data;
    else if (result) errors.push(...issuesOf(name, result.error));
  }
  if (errors.length === 0) return input;
  throw new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors,
  });
};

/** Adds a contract route. Its input and output are checked against the contract on every call. */
export const addRoute = <const R extends Route>(
  app: FastifyInstance,
  route: R,
  handler: RouteHandler<R>,
): void => {
  const name = `${route.method} ${route.path}`;
  const [success] = Object.entries(route.responses);
  if (!success) throw new Error(`${name} has no response`);
  const [status, response] = success;

  app.route({
    method: route.method,
    url: route.path,
    config: { auth: route.auth, access: route.access },
    // A HEAD request would otherwise open an event stream.
    exposeHeadRoute: !(
      response &&
      'contentType' in response &&
      response.contentType === 'text/event-stream'
    ),
    handler: async (request, reply) => {
      // The schemas that parse it are the ones its type comes from.
      const input = parseInput(route, request) as unknown as RouteInput<R>;
      const output: unknown = await handler(input, request, reply);
      if (response !== null && !(response instanceof z.ZodType)) return reply;
      reply.code(Number(status));
      if (response === null) return reply.send();
      const result = response.safeParse(output);
      if (result.success) return reply.send(result.data);
      const issues = issuesOf('response', result.error)
        .map(({ path, message }) => `${path}: ${message}`)
        .join('; ');
      throw new Error(`${name} broke its contract. ${issues}`);
    },
  });
};
