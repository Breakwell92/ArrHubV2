import type { AttentionItemId, CallOptions, DownloadItem, ImportResult } from '@arrhub/contracts';
import { FailureError, QueueError } from '@arrhub/importer';
import type { Importer } from '@arrhub/importer';
import type { FeatureContext } from '../../app/feature.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The choices of a `failed_check` item in Needs attention, for its actions route. */
    failedCheck: FailedCheckActions;
  }
}

/**
 * A choice that can't go ahead: `not_found` when the item or its paused download is gone,
 * `conflict` when the item is not a failed language check, `unreachable` when qBittorrent didn't
 * answer.
 */
export class FailedCheckError extends Error {
  override readonly name = 'FailedCheckError';

  constructor(
    readonly kind: 'not_found' | 'conflict' | 'unreachable',
    message: string,
  ) {
    super(message);
  }
}

/**
 * What a `failed_check` item offers. Neither resolves the item: the actions route does that once a
 * choice succeeds.
 */
export interface FailedCheckActions {
  /**
   * Imports the paused download with the file's verdict, and takes the release off the blocklist
   * so it isn't treated as bad again. The result says whether the import went through.
   */
  keepAnyway(attentionItemId: AttentionItemId, options?: CallOptions): Promise<ImportResult>;
  /**
   * Removes the torrent with its data. When the check was sure, the release is already blocklisted
   * and a search already ran. When it was unsure, this blocklists the release and searches again
   * too.
   */
  searchAgain(attentionItemId: AttentionItemId, options?: CallOptions): Promise<void>;
}

const fail = (kind: FailedCheckError['kind'], message: string): never => {
  throw new FailedCheckError(kind, message);
};

/** Answers the importer's and failure handler's refusals in this module's terms. */
const translated = async <Result>(work: () => Promise<Result>): Promise<Result> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof QueueError || error instanceof FailureError)
      fail(error.kind, error.message);
    throw error;
  }
};

export const createFailedCheckActions = (
  { database, app }: Pick<FeatureContext, 'database' | 'app'>,
  importer: Importer,
): FailedCheckActions => {
  /** The item, and the download its check paused. */
  const load = (attentionItemId: AttentionItemId) => {
    const item =
      database.attention.get(attentionItemId) ?? fail('not_found', 'No such Needs attention item');
    if (item.kind !== 'failed_check' || !item.releaseId || !item.titleId) {
      return fail('conflict', 'The item is not a failed language check');
    }
    const { releaseId, titleId } = item;
    const held = (candidate: DownloadItem) => {
      const record = database.imports.get(candidate.id);
      return record !== undefined && 'heldReason' in record;
    };
    const download =
      database.downloads
        .list()
        .find(
          (candidate: DownloadItem) =>
            candidate.releaseId === releaseId && candidate.titleId === titleId && held(candidate),
        ) ?? fail('not_found', 'The paused download is no longer in the queue');
    const blocked = database.blocklist.list().filter((entry) => entry.releaseId === releaseId);
    return { item, download, blocked };
  };

  return {
    keepAnyway: async (attentionItemId, options = {}) => {
      const { item, download, blocked } = load(attentionItemId);
      const result = await translated(() =>
        importer.resume(download.id, {
          ...options,
          ...(item.verdict && { verdict: item.verdict }),
        }),
      );
      if (!result) return fail('not_found', 'The paused download could not be imported');
      if (result.status === 'imported') {
        database.transaction(() => {
          for (const entry of blocked) database.blocklist.delete(entry.id);
          database.grabs.update(download.grabId, { status: 'grabbed', error: null });
        });
      }
      return result;
    },

    searchAgain: async (attentionItemId, options = {}) => {
      const { item, download, blocked } = load(attentionItemId);
      if (blocked.length > 0) {
        await translated(() =>
          importer.remove(download.id, { blocklist: false, searchAgain: false }, options),
        );
        return;
      }
      if (!app.hasDecorator('failures')) {
        return fail('unreachable', 'Failed downloads are not handled on this server');
      }
      await translated(() => app.failures.failRelease(download.grabId, item.message, options));
    },
  };
};
