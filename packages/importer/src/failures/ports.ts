import type { BlocklistEntry, GrabId, IndexerId, InfoHash, TorrentStatus } from '@arrhub/contracts';
import { grabTag } from '@arrhub/search';
import type { ImporterDeps, ImporterStore } from '../ports.js';

/** What failure handling and seeding need. `Database` from `@arrhub/db` fits the store. */
export interface FailureStore extends Omit<ImporterStore, 'blocklist'> {
  blocklist: ImporterStore['blocklist'] & {
    find(release: {
      infoHash?: InfoHash;
      releaseName: string;
      indexerId: IndexerId;
    }): BlocklistEntry | undefined;
  };
}

export type FailureDeps = Pick<
  ImporterDeps,
  'client' | 'events' | 'searchAgain' | 'log' | 'now'
> & {
  store: FailureStore;
};

/** Every category ArrHub uses starts with this. */
export const categoryPrefix = 'arrhub-';

/**
 * Only a torrent in one of ArrHub's categories that carries the grab's tag is ever changed or
 * removed, so Radarr's and Sonarr's never are.
 */
export const isOurs = (torrent: TorrentStatus, grabId: GrabId): boolean =>
  torrent.category !== undefined &&
  torrent.category.startsWith(categoryPrefix) &&
  torrent.category.length > categoryPrefix.length &&
  torrent.tags.includes(grabTag(grabId));

export const sameHash = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
