import type { ServerRelease } from '@arrhub/contracts';
import { z } from 'zod';

export type Fetch = typeof fetch;

const latestUrl = 'https://api.github.com/repos/Breakwell92/ArrHubV2/releases/latest';
const timeoutMs = 15_000;

const AnswerSchema = z.object({
  tag_name: z.string().regex(/^v\d+\.\d+\.\d+$/),
  html_url: z.url({ protocol: /^https$/ }),
  published_at: z.iso.datetime(),
});

/** What to tell the admin when a check fails. */
export class ReleaseCheckError extends Error {}

/** The newest release on GitHub. Drafts and pre-releases are never the latest. */
export const findLatest = async (fetcher: Fetch, signal: AbortSignal): Promise<ServerRelease> => {
  let response: Response;
  try {
    response = await fetcher(latestUrl, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'arrhub' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
  } catch (error) {
    throw new ReleaseCheckError("GitHub didn't answer", { cause: error });
  }
  if (!response.ok) throw new ReleaseCheckError(`GitHub answered ${String(response.status)}`);
  const answer = AnswerSchema.safeParse(await response.json().catch(() => undefined));
  if (!answer.success) {
    throw new ReleaseCheckError("GitHub's answer could not be read", { cause: answer.error });
  }
  const { tag_name: version, html_url: notesUrl, published_at: publishedAt } = answer.data;
  return { version, notesUrl, publishedAt };
};

const numbersOf = (version: string) =>
  /^v?(\d+)\.(\d+)\.(\d+)(?:-|$)/.exec(version)?.slice(1).map(Number);

/**
 * Whether a release is newer than what runs. A build from between releases is named after the one
 * before it, as in 0.3.1-34-g90e28b8, so it is newer than v0.3.1 and older than v0.3.2. A version
 * without numbers can't be compared, and is left alone. `deploy/update-latest.js` has the same rule.
 */
export const isNewer = (release: string, running: string): boolean => {
  const theirs = numbersOf(release);
  const ours = numbersOf(running);
  if (!theirs || !ours) return false;
  const at = theirs.findIndex((number, index) => number !== ours[index]);
  return at >= 0 && (theirs[at] ?? 0) > (ours[at] ?? 0);
};
