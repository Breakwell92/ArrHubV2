import { DownloadItemIdSchema, DownloadItemStatusSchema } from '@arrhub/contracts';
import type { AttentionEntry, DownloadItemStatus, Problem, QueueItem } from '@arrhub/contracts';
import { z } from 'zod';
import { refusal } from '../guards/refusal.js';
import { confirm } from '../registry/confirm.js';
import { defineTool, errorReply, jsonReply } from '../registry/tool.js';

/*
 * TMDB: the download is named by its torrent name, which is the release name, and the title by its
 * ArrHub id, as get_queue does. The queue's `titleName` is TMDB's and is never used.
 *
 * What it does, through the routes the web UI uses:
 *
 * - When the post-download check already flagged the download (an open `failed_check` item in
 *   Needs attention), it takes that item's "search again". That is the failure handler's
 *   `failRelease`: the torrent and its data go, the release is blocklisted as the wrong language,
 *   and V2 searches again.
 * - Otherwise it removes the download from the queue with "blocklist" and "search again". The
 *   torrent and its data go, the release is blocklisted and V2 searches again. That route records
 *   the blocklist reason as `manual`, as no route takes "wrong language" for any download yet.
 *
 * Files already imported to the library stay, as with `failRelease`. It always asks the person
 * first, since it deletes the downloaded data. The search again is V2's own automatic search, so
 * its grab, if any, is not one of the model's and doesn't count towards the daily cap.
 */

// Downloaded in full: it is seeding, waits for import, or was imported.
const finished = new Set<DownloadItemStatus>(['seeding', 'complete', 'imported']);

const removeRefusal = (problem: Problem): string | undefined => {
  switch (problem.status) {
    case 404:
      return 'Nothing changed: the download is gone from the queue.';
    case 409:
      return 'Nothing changed: Needs attention already handled it.';
    case 502:
      return 'Nothing changed: the download client did not answer. Try again later.';
    default:
      return undefined;
  }
};

export default defineTool({
  name: 'report_wrong',
  title: 'Report the wrong language',
  description:
    'Reports a finished download as the wrong language, by the id get_queue gave: removes the ' +
    'download and its data, blocklists the release and searches again. Files already imported ' +
    'stay. Asks the user to confirm first.',
  input: z.object({
    downloadId: DownloadItemIdSchema.describe('The id of a download, from get_queue'),
  }),
  sources: ['release-names', 'download-client', 'arrhub'],
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  run: async ({ downloadId }, { api, mcp }) => {
    const signal = mcp.mcpReq.signal;
    const [queue, attention] = await Promise.all([
      api.queue.list({
        query: { pageSize: 200, status: [...DownloadItemStatusSchema.options] },
        signal,
      }),
      api.attention.list({
        query: { resolved: false, kind: ['failed_check'], pageSize: 200 },
        signal,
      }),
    ]);
    const item: QueueItem | undefined = queue.items.find(({ id }) => id === downloadId);
    if (!item) {
      return errorReply('No download has that id. get_queue with includeImported lists them.');
    }
    const flagged: AttentionEntry | undefined = attention.items.find(
      (entry) => entry.releaseId === item.releaseId && entry.titleId === item.titleId,
    );
    if (!flagged && !finished.has(item.status)) {
      return errorReply(
        `Nothing changed: the download has not finished (${item.status}). Report it once it has.`,
      );
    }

    const confirmed = confirm(
      mcp,
      `Report ${item.torrentName} as the wrong language? ArrHub will remove the download and ` +
        'its data from the download client, blocklist the release and search again. Files ' +
        'already imported stay.',
    );
    if (confirmed !== true) return confirmed;

    try {
      if (flagged) {
        await api.attention.act({
          params: { attentionItemId: flagged.id },
          body: { action: 'search_again' },
          signal,
        });
      } else {
        await api.queue.remove({
          params: { downloadItemId: item.id },
          query: { blocklist: true, searchAgain: true },
          signal,
        });
      }
    } catch (error) {
      const reply = refusal(error, removeRefusal);
      if (reply) return reply;
      throw error;
    }
    return jsonReply({
      reported: true,
      downloadId: item.id,
      releaseId: item.releaseId,
      titleId: item.titleId,
      name: item.torrentName,
      blocklisted: true,
      searchingAgain: true,
      via: flagged ? 'failed_check' : 'queue',
    });
  },
});
