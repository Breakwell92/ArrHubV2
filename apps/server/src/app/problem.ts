import { STATUS_CODES } from 'node:http';
import type { Problem } from '@arrhub/contracts';
import type { FastifyReply } from 'fastify';

/** Thrown to answer a request with a problem. Everything in it reaches the client. */
export class ProblemError extends Error {
  override readonly name = 'ProblemError';

  constructor(readonly problem: Problem) {
    super(problem.title);
  }
}

/** Answers with a problem: `const title = database.titles.get(id) ?? fail(404, 'No such title')`. */
export const fail = (status: number, title: string, type = 'about:blank'): never => {
  throw new ProblemError({ type, title, status });
};

/** What to tell the client. Undefined when the fault is ours, and its message stays in the log. */
export const problemFrom = (error: unknown): Problem | undefined => {
  if (error instanceof ProblemError) return error.problem;
  if (!(error instanceof Error && 'code' in error && 'statusCode' in error)) return undefined;
  const { code, statusCode: status } = error;
  // Fastify's own refusals, such as a body that isn't JSON. An error from a library can carry a
  // status too, but that is the status of some other request.
  if (typeof status !== 'number' || status < 400 || status >= 500) return undefined;
  if (!String(code).startsWith('FST_')) return undefined;
  return { type: 'about:blank', title: STATUS_CODES[status] ?? 'Bad Request', status };
};

export const sendProblem = (reply: FastifyReply, problem: Problem): FastifyReply => {
  if (problem.status === 401) reply.header('www-authenticate', 'Bearer');
  return reply.code(problem.status).type('application/problem+json').send(JSON.stringify(problem));
};
