import { randomUUID } from 'node:crypto';
import type {
  Episode,
  ExternalIds,
  Indexer,
  MediaFile,
  QualityProfile,
  Season,
  Title,
} from '@arrhub/contracts';
import type { ImportTarget, TargetState } from '../target.js';

const now = '2026-12-21T00:00:00.000Z';
// Ids are branded strings. Any UUID will do here.
const id = (): never => randomUUID() as never;

export interface MemoryTargetSeed extends Partial<TargetState> {
  /** Paths there are files at. */
  onDisk?: string[];
  /** The seasons and episodes a series gets when added, by season. */
  episodes?: (ids: ExternalIds) => Record<number, number>;
}

/** V2 in memory, for the import's own tests. */
export const createMemoryTarget = (seed: MemoryTargetSeed = {}) => {
  const titles: Title[] = [...(seed.titles ?? [])];
  const qualityProfiles: QualityProfile[] = [...(seed.qualityProfiles ?? [])];
  const indexers: Indexer[] = [...(seed.indexers ?? [])];
  const mediaFolders = [...(seed.mediaFolders ?? [])];
  const seasons: Season[] = [];
  const episodes: Episode[] = [];
  const files: MediaFile[] = [];
  const onDisk = new Set(seed.onDisk ?? []);

  const target: ImportTarget = {
    state: () =>
      Promise.resolve({
        titles: [...titles],
        qualityProfiles: [...qualityProfiles],
        indexers: [...indexers],
        mediaFolders: [...mediaFolders],
        configuredRoots: seed.configuredRoots ?? [],
        definitions: seed.definitions ?? [],
        canLookUp: seed.canLookUp ?? { film: true, series: true },
      }),
    children: (titleId) => ({
      seasons: seasons.filter((season) => season.titleId === titleId),
      episodes: episodes.filter((episode) => episode.titleId === titleId),
    }),
    hasFile: (path) => files.some((file) => file.path === path),
    fileExists: (path) => Promise.resolve(onDisk.has(path)),
    addMediaFolder: (folder) => {
      mediaFolders.push(folder);
      return Promise.resolve();
    },
    createProfile: (profile) => {
      const created = { ...profile, id: id(), createdAt: now, updatedAt: now };
      qualityProfiles.push(created);
      return Promise.resolve(created.id);
    },
    updateProfile: (profileId, profile) => {
      const index = qualityProfiles.findIndex((stored) => stored.id === profileId);
      const stored = qualityProfiles[index];
      if (!stored) return Promise.reject(new Error('No such quality profile'));
      qualityProfiles[index] = { ...stored, ...profile };
      return Promise.resolve();
    },
    createIndexer: (indexer) => {
      indexers.push({
        ...indexer,
        id: id(),
        hasApiKey: false,
        createdAt: now,
        updatedAt: now,
      });
      return Promise.resolve();
    },
    updateIndexer: (indexerId, changes) => {
      const stored = indexers.find((indexer) => indexer.id === indexerId);
      if (!stored) return Promise.reject(new Error('No such indexer'));
      Object.assign(stored, changes);
      return Promise.resolve();
    },
    addTitle: (body) => {
      const title: Title = {
        id: id(),
        mediaType: body.mediaType,
        title: `Title ${String(titles.length + 1)}`,
        alternativeTitles: [],
        externalIds: body.externalIds,
        monitored: body.monitored,
        waitForMatch: false,
        ...(body.qualityProfileId !== undefined && { qualityProfileId: body.qualityProfileId }),
        ...(body.rootFolder !== undefined && { rootFolder: body.rootFolder }),
        ...(body.folder !== undefined && { folder: body.folder }),
        ...(body.languagePreference !== undefined && {
          languagePreference: body.languagePreference,
        }),
        createdAt: now,
        updatedAt: now,
      };
      titles.push(title);
      const plan = body.mediaType === 'series' ? (seed.episodes?.(body.externalIds) ?? {}) : {};
      for (const [number, count] of Object.entries(plan)) {
        const season: Season = {
          id: id(),
          titleId: title.id,
          seasonNumber: Number(number),
          monitored: body.monitored && Number(number) > 0,
          episodeCount: count,
          createdAt: now,
          updatedAt: now,
        };
        seasons.push(season);
        for (let episode = 1; episode <= count; episode += 1) {
          episodes.push({
            id: id(),
            titleId: title.id,
            seasonId: season.id,
            seasonNumber: season.seasonNumber,
            episodeNumber: episode,
            monitored: season.monitored,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      return Promise.resolve({ id: title.id, ...target.children(title.id) });
    },
    updateTitle: (titleId, changes) => {
      const stored = titles.find((title) => title.id === titleId);
      if (!stored) return Promise.reject(new Error('No such title'));
      Object.assign(stored, changes);
      return Promise.resolve();
    },
    setSeasonMonitored: (titleId, seasonId, monitored) => {
      const season = seasons.find((stored) => stored.id === seasonId && stored.titleId === titleId);
      if (!season) return Promise.reject(new Error('No such season'));
      season.monitored = monitored;
      return Promise.resolve();
    },
    setLanguagePreference: (titleId, preference) => {
      const stored = titles.find((title) => title.id === titleId);
      if (!stored) return Promise.reject(new Error('No such title'));
      stored.languagePreference = preference;
      return Promise.resolve();
    },
    recordFile: (file) => {
      files.push({ ...file, id: id(), addedAt: now });
      return Promise.resolve();
    },
  };
  return { target, titles, qualityProfiles, indexers, mediaFolders, seasons, episodes, files };
};
