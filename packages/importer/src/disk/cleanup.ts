// Cleanup suggestions: what could go to free disk space. Nothing here removes anything; the user
// accepts each one. v1 (ArrHubDesktop, electron/main/index.ts) has no cleanup suggestion rules to
// port, so these follow the ticket's two examples (DEV-379).
import { stat } from 'node:fs/promises';
import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  CleanupSuggestion,
  DownloadClient,
  DownloadItem,
  DownloadItemStatus,
  GrabId,
  ImportResult,
  IsoDateTime,
  MediaFile,
  Title,
  TitleId,
  TorrentStatus,
} from '@arrhub/contracts';
import { grabTag } from '@arrhub/search';
import { isOurs, sameHash } from '../failures/ports.js';
import { inside, mapPath, strictlyInside } from '../paths.js';
import type { PathMapping } from '../paths.js';
import type { ImportRecord } from '../ports.js';
import type { SeedTarget } from '../seeding/seeding.js';

/** What the suggestions read. `Database` from `@arrhub/db` fits. */
export interface CleanupStore {
  titles: { get(id: TitleId): Pick<Title, 'title'> | undefined };
  downloads: { list(filter?: { statuses?: readonly DownloadItemStatus[] }): DownloadItem[] };
  files: { findByPath(path: string): MediaFile | undefined };
  imports: { get(downloadItemId: DownloadItem['id']): ImportRecord | undefined };
}

/** What a file on disk is, as far as the suggestions care. */
export interface FileFacts {
  isFile: boolean;
  sizeBytes: number;
  /** More than one means another name shares the data, so removing this one frees nothing. */
  links: number;
}

export type ReadFile = (path: string) => Promise<FileFacts | undefined>;

const readFile: ReadFile = async (path) => {
  try {
    const found = await stat(path);
    return { isFile: found.isFile(), sizeBytes: found.size, links: found.nlink };
  } catch {
    return undefined;
  }
};

export interface CleanupDeps {
  store: CleanupStore;
  /** Undefined until a download client is set up. */
  client(): DownloadClient | undefined;
  settings(): {
    target: SeedTarget;
    pathMappings: readonly PathMapping[];
    /** Files outside them are never suggested. */
    mediaRoots: readonly string[];
  };
  /** For tests. Reads the disk by default. */
  readFile?: ReadFile;
  now?: () => Date;
}

export interface CleanupResult {
  items: CleanupSuggestion[];
  reclaimableBytes: number;
  /** What couldn't be checked. */
  warnings: string[];
}

const day = 86_400;

const describeSeconds = (seconds: number): string => {
  if (seconds >= day) return `${String(Math.round((seconds / day) * 10) / 10)} days`;
  if (seconds >= 3600) return `${String(Math.round((seconds / 3600) * 10) / 10)} hours`;
  return `${String(Math.round(seconds / 60))} minutes`;
};

/**
 * Why a finished torrent could go, or undefined when it should keep seeding. With a target, it
 * could go once it reaches either limit, as the seeding job decides; with none, only once
 * qBittorrent has stopped it.
 */
export function seedingDone(
  torrent: Pick<TorrentStatus, 'status' | 'ratio' | 'seedingSeconds'>,
  target: SeedTarget,
  seededSince: Date | undefined,
  now: Date,
): string | undefined {
  if (torrent.status === 'complete') return 'qBittorrent has stopped seeding it';
  if (torrent.status !== 'seeding') return undefined;
  const { seedRatio, seedMinutes } = target;
  const { ratio } = torrent;
  if (seedRatio !== undefined && ratio !== undefined && ratio >= seedRatio) {
    return `It has seeded to a ratio of ${ratio.toFixed(2)}, past the target of ${String(seedRatio)}`;
  }
  if (seedMinutes === undefined) return undefined;
  const seconds =
    torrent.seedingSeconds ??
    (seededSince ? Math.floor((now.getTime() - seededSince.getTime()) / 1000) : undefined);
  if (seconds === undefined || seconds < seedMinutes * 60) return undefined;
  return `It has seeded for ${describeSeconds(seconds)}, past the target of ${describeSeconds(seedMinutes * 60)}`;
}

const resultOf = (record: ImportRecord | undefined): ImportResult | undefined =>
  record && 'result' in record && record.result.status === 'imported' ? record.result : undefined;

interface TitleImport {
  createdAt: IsoDateTime;
  paths: string[];
}

/** Suggests what could go. Reads qBittorrent and the disk, and changes nothing. */
export class CleanupAdvisor {
  readonly #deps: CleanupDeps;

  constructor(deps: CleanupDeps) {
    this.#deps = deps;
  }

  get #read(): ReadFile {
    return this.#deps.readFile ?? readFile;
  }

  get #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  /** Every suggestion, the most space first. */
  async suggest(options: CallOptions = {}): Promise<CleanupResult> {
    const warnings: string[] = [];
    const items = [
      ...(await this.seededTorrents(warnings, options)),
      ...(await this.supersededFiles()),
    ].sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
    return {
      items,
      reclaimableBytes: items.reduce((sum, { reclaimableBytes }) => sum + reclaimableBytes, 0),
      warnings,
    };
  }

  /**
   * Imported torrents still in qBittorrent that are done seeding. Left out: one whose data holds a
   * library file, since removing a download removes its data, and one whose library files are all
   * hard links to its data, since removing it would free nothing.
   */
  async seededTorrents(
    warnings: string[] = [],
    options: CallOptions = {},
  ): Promise<CleanupSuggestion[]> {
    const { store } = this.#deps;
    const client = this.#deps.client();
    if (!client) {
      warnings.push('No download client is set up, so finished torrents were not checked');
      return [];
    }
    const { target, pathMappings } = this.#deps.settings();
    const byGrab = new Map<GrabId, DownloadItem[]>();
    for (const item of store.downloads.list({ statuses: ['imported'] })) {
      if (item.downloadPath === undefined) continue;
      byGrab.set(item.grabId, [...(byGrab.get(item.grabId) ?? []), item]);
    }
    const suggestions: CleanupSuggestion[] = [];
    for (const [grabId, items] of byGrab) {
      let torrents: TorrentStatus[];
      try {
        torrents = await client.listByTag(grabTag(grabId), options);
      } catch (error) {
        if (!(error instanceof PluginError)) throw error;
        warnings.push(
          `qBittorrent didn't answer, so finished torrents were not checked: ${error.message}`,
        );
        return suggestions;
      }
      for (const item of items) {
        const torrent = torrents.find((one) => sameHash(one.infoHash, item.infoHash));
        if (!torrent || !isOurs(torrent, grabId)) continue;
        const result = resultOf(store.imports.get(item.id));
        const since = result ? new Date(result.createdAt) : new Date(item.updatedAt);
        const reason = seedingDone(torrent, target, since, this.#now);
        if (!reason) continue;
        const files = result?.files ?? [];
        const content = mapPath(torrent.contentPath ?? torrent.savePath, pathMappings);
        if (files.some(({ destinationPath }) => inside(content, destinationPath))) continue;
        let linked = 0;
        for (const { destinationPath, sizeBytes } of files) {
          const facts = await this.#read(destinationPath);
          if (facts && facts.links > 1) linked += sizeBytes;
        }
        const reclaimableBytes = Math.max(0, torrent.sizeBytes - linked);
        if (reclaimableBytes === 0) continue;
        const titleName = store.titles.get(item.titleId)?.title;
        suggestions.push({
          kind: 'seeded_torrent',
          id: `seeded_torrent:${item.id}`,
          titleId: item.titleId,
          ...(titleName && { titleName }),
          reason: `${reason}. Its library files stay.`,
          reclaimableBytes,
          downloadItemId: item.id,
          torrentName: item.torrentName,
          ...(torrent.ratio !== undefined && { ratio: Math.max(0, torrent.ratio) }),
          ...(torrent.seedingSeconds !== undefined && {
            seedingSeconds: Math.max(0, Math.floor(torrent.seedingSeconds)),
          }),
        });
      }
    }
    return suggestions;
  }

  /**
   * Library files a later import of the same title replaced, still on disk because removing them
   * failed. ArrHub knows each one: an earlier import of the title wrote it, it is no longer in the
   * library, and a later import of that title followed. Only files inside a media root count.
   */
  async supersededFiles(): Promise<(CleanupSuggestion & { kind: 'superseded_file' })[]> {
    const { store } = this.#deps;
    const { mediaRoots } = this.#deps.settings();
    const byTitle = new Map<TitleId, TitleImport[]>();
    for (const item of store.downloads.list()) {
      const result = resultOf(store.imports.get(item.id));
      if (!result) continue;
      const paths = result.files.map(({ destinationPath }) => destinationPath);
      byTitle.set(item.titleId, [
        ...(byTitle.get(item.titleId) ?? []),
        { createdAt: result.createdAt, paths },
      ]);
    }
    const suggestions: (CleanupSuggestion & { kind: 'superseded_file' })[] = [];
    const seen = new Set<string>();
    for (const [titleId, imports] of byTitle) {
      const title = store.titles.get(titleId);
      if (!title) continue;
      imports.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const [index, earlier] of imports.entries()) {
        const later = imports.slice(index + 1);
        const next = later[0];
        if (!next) continue;
        for (const path of earlier.paths) {
          if (seen.has(path)) continue;
          if (store.files.findByPath(path)) continue;
          if (later.some(({ paths }) => paths.includes(path))) continue;
          if (!mediaRoots.some((root) => strictlyInside(root, path))) continue;
          const facts = await this.#read(path);
          if (!facts?.isFile) continue;
          seen.add(path);
          suggestions.push({
            kind: 'superseded_file',
            id: `superseded_file:${path}`,
            titleId,
            titleName: title.title,
            reason: 'A later import replaced it, but the old file is still on disk',
            reclaimableBytes: facts.links > 1 ? 0 : facts.sizeBytes,
            path,
            replacedAt: next.createdAt,
          });
        }
      }
    }
    return suggestions;
  }
}
