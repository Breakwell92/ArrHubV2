import { queueRoutes } from '@arrhub/contracts';
import type { DownloadItemStatus, QueueItem } from '@arrhub/contracts';
import { QueueError } from '@arrhub/importer';
import type { ImporterDeps } from '@arrhub/importer';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { roleHere } from '../../auth/auth.js';
import { gameDetailsOf } from '../library/games/details.js';
import { hideDownload } from '../library/hide-folders.js';
import { createFailedCheckActions } from './failed-check.js';
import { createImporter } from './importer.js';
import type { LanguageCheckOptions } from './language-check.js';

/** How often qBittorrent is asked how ArrHub's torrents are doing. */
export const pollEveryMs = 5_000;
const removeTimeoutMs = 30_000;
// An import links or copies the files, and the language check may read them first.
const importTimeoutMs = 10 * 60_000;

const statusOf = { not_found: 404, conflict: 409, unreachable: 502 } as const;

/** Answers the importer's refusals with their HTTP status. */
const answered = async <Result>(work: () => Promise<Result>): Promise<Result> => {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof QueueError)) throw error;
    return fail(statusOf[error.kind], error.message);
  }
};

// The queue shows what is still on its way unless asked for imported downloads too.
const unfinished: DownloadItemStatus[] = [
  'queued',
  'downloading',
  'seeding',
  'paused',
  'stalled',
  'checking',
  'error',
  'complete',
];

const sortValue = {
  createdAt: (item: QueueItem) => item.createdAt,
  progress: (item: QueueItem) => item.progress,
};

/** The download queue, the job that follows it, and the import of each finished download. */
export const createQueueFeature = (
  deps: Partial<ImporterDeps> = {},
  languageCheck: LanguageCheckOptions = {},
): Feature =>
  defineFeature((context) => {
    const { route, jobs, database, app } = context;
    const importer = createImporter(context, deps, languageCheck);
    app.decorate('importer', importer);
    app.decorate('failedCheck', createFailedCheckActions(context, importer));
    jobs.every(pollEveryMs, {
      name: 'importer.poll',
      run: ({ signal }) => importer.poll({ signal }),
    });

    // Games are named by IGDB, which the library doesn't store.
    route(queueRoutes.list).handle(async ({ query }, request) => {
      await gameDetailsOf(context).warmAll();
      const items = database.downloads
        .list({ statuses: query.status ?? unfinished })
        .map((item) => importer.queueItem(item));
      const field = query.sort.replace(/^-/, '') as keyof typeof sortValue;
      const direction = query.sort.startsWith('-') ? -1 : 1;
      const sorted = items.toSorted((a, b) => {
        const left = sortValue[field](a);
        const right = sortValue[field](b);
        return left < right ? -direction : left > right ? direction : 0;
      });
      const start = (query.page - 1) * query.pageSize;
      const shown = sorted.slice(start, start + query.pageSize);
      return {
        items: roleHere(request) === 'admin' ? shown : shown.map(hideDownload),
        total: sorted.length,
      };
    });

    route(queueRoutes.remove).handle(async ({ params, query }) => {
      await answered(() =>
        importer.remove(
          params.downloadItemId,
          { blocklist: query.blocklist ?? false, searchAgain: query.searchAgain ?? false },
          { signal: AbortSignal.timeout(removeTimeoutMs) },
        ),
      );
    });

    // Imports now instead of at the next hourly retry. The hourly retry keeps running.
    route(queueRoutes.retryImport).handle(async ({ params }, request) => {
      await answered(() =>
        importer.retry(params.downloadItemId, { signal: AbortSignal.timeout(importTimeoutMs) }),
      );
      const item =
        database.downloads.get(params.downloadItemId) ??
        fail(404, 'The download left the queue while it was imported');
      const shown = importer.queueItem(item);
      return roleHere(request) === 'admin' ? shown : hideDownload(shown);
    });
  });

export default createQueueFeature();
