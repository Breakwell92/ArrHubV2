import type { QueueItem } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';

/** Where a "Retry import" of one download stands, for its drawer. */
export type ImportRetry =
  | { state: 'running' }
  | { state: 'imported' }
  | { state: 'paused'; message: string }
  | { state: 'failed'; message: string };

/** What the import said when it ended, from the download the server answered with. */
export const retryOutcome = (item: QueueItem): ImportRetry => {
  const result = item.importResult;
  if (result?.status === 'imported') return { state: 'imported' };
  if (!result && item.error?.startsWith('Import paused: ')) {
    return { state: 'paused', message: item.error.slice('Import paused: '.length) };
  }
  return { state: 'failed', message: result?.error ?? item.error ?? 'The import failed again.' };
};

/** Why the retry didn't run at all. */
export const retryRefusal = (error: unknown): ImportRetry => {
  if (error instanceof ApiError) {
    if (error.status === 404) return { state: 'failed', message: 'It has already left the queue.' };
    if (error.status === 502) {
      return { state: 'failed', message: `The download client didn't answer: ${error.message}` };
    }
    return { state: 'failed', message: error.message };
  }
  return {
    state: 'failed',
    message: "The server didn't answer. Check the connection and try again.",
  };
};

/** Says how it went, as the drawer and a screen reader read it. */
export const describeRetry = (retry: ImportRetry): string => {
  switch (retry.state) {
    case 'running':
      return 'Importing…';
    case 'imported':
      return 'Imported.';
    case 'paused':
      return `Import paused: ${retry.message}`;
    case 'failed':
      return `Still failing: ${retry.message}`;
  }
};
