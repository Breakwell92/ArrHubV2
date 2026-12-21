import { DownloadItemStatusSchema } from '@arrhub/contracts';
import type { DownloadItemStatus, ImportResult, QueueItem } from '@arrhub/contracts';
import { z } from 'zod';
import { defineTool, jsonReply } from '../registry/tool.js';
import { compactVerdict, gigabytes, scrubText } from './explain_release.js';
import type { CompactVerdict } from './explain_release.js';

/*
 * TMDB: the queue API names each download's title with its TMDB name (`titleName`), so that is
 * left out and the title is its id. A download is named by its torrent name, which is the release
 * name. Errors are ArrHub's words, but they can quote a path, a link or the title's name, so those
 * are taken out of them. The import's files are counted, never listed, since their paths are on
 * this server and named after the TMDB title.
 */

export interface QueueEntry {
  id: QueueItem['id'];
  titleId: QueueItem['titleId'];
  releaseId: QueueItem['releaseId'];
  name: string;
  status: DownloadItemStatus;
  /** Per cent done. */
  pct: number;
  gb: number;
  /** Megabytes a second, while it downloads. */
  mbps?: number;
  etaSeconds?: number;
  seeds?: number;
  error?: string;
  /** The import, and the language check of the imported files. */
  check?: {
    status: ImportResult['status'];
    files: number;
    lang?: CompactVerdict;
    error?: string;
  };
}

const allStatuses = DownloadItemStatusSchema.options;

const toEntry = (item: QueueItem): QueueEntry => {
  const hide = [item.titleName];
  const result = item.importResult;
  return {
    id: item.id,
    titleId: item.titleId,
    releaseId: item.releaseId,
    name: item.torrentName,
    status: item.status,
    pct: Math.round(item.progress * 1000) / 10,
    gb: gigabytes(item.sizeBytes),
    ...(item.downloadBytesPerSecond > 0 && {
      mbps: Math.round((item.downloadBytesPerSecond / 1024 ** 2) * 10) / 10,
    }),
    ...(item.etaSeconds !== undefined && { etaSeconds: item.etaSeconds }),
    ...(item.seeders !== undefined && { seeds: item.seeders }),
    ...(item.error !== undefined && { error: scrubText(item.error, hide, 200) }),
    ...(result && {
      check: {
        status: result.status,
        files: result.files.length,
        ...(result.verdict && { lang: compactVerdict(result.verdict) }),
        ...(result.error !== undefined && { error: scrubText(result.error, hide, 200) }),
      },
    }),
  };
};

export default defineTool({
  name: 'get_queue',
  title: 'Download queue',
  description:
    'Downloads by release name: status, progress, speed, and once done, the import and the ' +
    'language check of the downloaded files. Titles are given by ArrHub id. Newest first. ' +
    'Changes nothing.',
  input: z.object({
    status: z.array(DownloadItemStatusSchema).optional(),
    includeImported: z
      .boolean()
      .default(false)
      .describe('Also list downloads that are already imported'),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  sources: ['download-client', 'release-names', 'files', 'arrhub'],
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async ({ status, includeImported, limit }, { api, mcp }) => {
    const statuses = status ?? (includeImported ? allStatuses : undefined);
    const page = await api.queue.list({
      query: { pageSize: limit, sort: '-createdAt', ...(statuses && { status: [...statuses] }) },
      signal: mcp.mcpReq.signal,
    });
    return jsonReply({ total: page.total, items: page.items.map(toEntry) });
  },
});
