import { ApiError } from '@arrhub/contracts/client';

const unreachable = "The server didn't answer. Check the connection and try again.";

/** One sentence for a failed request, for an alert under a form. */
export const problemMessage = (reason: unknown): string => {
  if (reason instanceof ApiError) return reason.problem.detail ?? reason.problem.title;
  return unreachable;
};

/**
 * What the server said about each field of a refused body, by path without `body.`, such as
 * `categories.film`. Empty for any other failure.
 */
export const fieldErrors = (reason: unknown): Record<string, string> => {
  if (!(reason instanceof ApiError)) return {};
  return Object.fromEntries(
    (reason.problem.errors ?? []).map(({ path, message }) => [
      path.replace(/^body\./, ''),
      message,
    ]),
  );
};

/** True when `value` is an http or https address, as the contract's UrlSchema wants. */
export const isWebAddress = (value: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};
