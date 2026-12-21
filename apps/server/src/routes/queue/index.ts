import { queueRoutes } from '@arrhub/contracts';
import type { DownloadItemStatus, QueueItem } from '@arrhub/contracts';
import { QueueError } from '@arrhub/importer';
import type { ImporterDeps } from '@arrhub/importer';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { createFailedCheckActions } from './failed-check.js';
import { createImporter } from './importer.js';
import type { LanguageCheckOptions } from './language-check.js';

/** How often qBittorrent is asked how ArrHub's torrents are doing. */
export const pollEveryMs = 5_000;
const removeTimeoutMs = 30_000;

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

    route(queueRoutes.list).handle(({ query }) => {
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
      return { items: sorted.slice(start, start + query.pageSize), total: sorted.length };
    });

    route(queueRoutes.remove).handle(async ({ params, query }) => {
      try {
        await importer.remove(
          params.downloadItemId,
          { blocklist: query.blocklist ?? false, searchAgain: query.searchAgain ?? false },
          { signal: AbortSignal.timeout(removeTimeoutMs) },
        );
      } catch (error) {
        if (!(error instanceof QueueError)) throw error;
        fail(error.kind === 'not_found' ? 404 : 502, error.message);
      }
    });
  });

export default createQueueFeature();
