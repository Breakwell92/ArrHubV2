import type { Problem } from '@arrhub/contracts';

/** Thrown by a route handler to answer with a problem. */
export class ProblemError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.title);
  }
}

export const fail = (status: number, title: string, type = 'about:blank'): never => {
  throw new ProblemError({ type, title, status });
};
