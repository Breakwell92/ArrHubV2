import type { z } from 'zod';
import {
  ReleaseSchema,
  type ExternalIds,
  type GamePlatform,
  type IndexerId,
  type MediaType,
} from '../domain/index.js';
import type { CallOptions } from './common.js';

/** What to look for, in terms every indexer shares. Each provider maps it to its own categories. */
export type IndexerQuery = {
  mediaType: MediaType;
  /** For games. Only categories mapped to this platform are searched. */
  platform?: GamePlatform;
  /**
   * The indexer's own category ids to search, in place of those its definition maps to the media
   * type and platform. For a category map changed in the settings, so only for one indexer.
   */
  categories?: readonly number[];
} & (
  | { kind: 'text'; text: string }
  | { kind: 'film'; title: string; year?: number; externalIds?: ExternalIds }
  // Without an episode it looks for the whole season.
  | {
      kind: 'episode';
      title: string;
      season: number;
      episode?: number;
      externalIds?: ExternalIds;
    }
);

/** One of the indexer's own categories, and what ArrHub uses it for. */
export interface IndexerCategory {
  id: number;
  name: string;
  mediaTypes: readonly MediaType[];
  /** Empty unless it is a game category. */
  platforms: readonly GamePlatform[];
}

export interface IndexerCapabilities {
  categories: readonly IndexerCategory[];
  /** Which ids it can search by. Empty means title searches only. */
  filmIds: readonly (keyof ExternalIds)[];
  episodeIds: readonly (keyof ExternalIds)[];
}

/** A search hit, before it is parsed, matched to a title and stored as a `Release`. */
export const IndexerResultSchema = ReleaseSchema.pick({
  releaseName: true,
  indexerId: true,
  downloadUrl: true,
  detailsUrl: true,
  infoHash: true,
  sizeBytes: true,
  seeders: true,
  leechers: true,
  publishDate: true,
  guid: true,
  categories: true,
  attributes: true,
});
export type IndexerResult = z.infer<typeof IndexerResultSchema>;

/** A torrent to hand to a download client. A link may hold a passkey, so it is fetched first. */
export type TorrentSource =
  { kind: 'magnet'; magnetUri: string } | { kind: 'file'; content: Uint8Array };

export interface IndexerProvider {
  readonly indexerId: IndexerId;
  getCapabilities(options?: CallOptions): Promise<IndexerCapabilities>;
  /**
   * Falls back to a title search when it can't search by the ids given. Returns nothing, without
   * asking the indexer, when no category matches the query's media type and platform.
   */
  search(query: IndexerQuery, options?: CallOptions): Promise<IndexerResult[]>;
  /** Resolves when the indexer works, and rejects with a `PluginError` when it doesn't. */
  test(options?: CallOptions): Promise<void>;
  /** The details page as the site sent it. Treat it as untrusted. */
  fetchDetails(detailsUrl: string, options?: CallOptions): Promise<string>;
  /** Follows a result's `downloadUrl`, which can be a magnet link or redirect to one. */
  fetchTorrent(downloadUrl: string, options?: CallOptions): Promise<TorrentSource>;
}
