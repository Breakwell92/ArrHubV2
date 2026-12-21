import { problemTypes } from '@arrhub/contracts';
import type { Problem } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { errorReply } from '../registry/tool.js';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { scrubText } from '../tools/explain_release.js';

/**
 * Turns the API's refusal of a change into a short error for the model, rather than a thrown
 * error. Answers undefined for anything else, such as a server that can't be reached, which the
 * tool lets throw.
 *
 * `words` names each refusal. With `detail: true` the server's own words follow, with links, keys
 * and paths taken out: only for routes whose errors can't name the title, as its name may be TMDB's.
 */
export const refusal = (
  error: unknown,
  words: (problem: Problem) => string | undefined,
  { detail = false }: { detail?: boolean } = {},
): CallToolResult | undefined => {
  if (!(error instanceof ApiError)) return undefined;
  const { problem } = error;
  const said = words(problem);
  if (said === undefined) return undefined;
  const why =
    detail && problem.detail !== undefined ? ` ${scrubText(problem.detail, [], 200)}` : '';
  return errorReply(`${said}${why}`);
};

/** What went wrong with each input, from a validation problem. Zod's words, never values. */
export const invalidInputs = (problem: Problem): string | undefined =>
  problem.type === problemTypes.validationFailed && problem.errors
    ? problem.errors
        .slice(0, 5)
        .map(({ path, message }) => `${path}: ${scrubText(message, [], 100)}`)
        .join('; ')
    : undefined;

export const isVpnRefusal = (problem: Problem) => problem.type === problemTypes.vpnCheckFailed;
