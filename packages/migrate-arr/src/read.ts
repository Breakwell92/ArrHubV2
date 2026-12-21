import type { ArrApp, ArrConnection } from '@arrhub/contracts';
import { z } from 'zod';
import {
  type ArrCustomFormat,
  type ArrIndexer,
  type ArrMovie,
  type ArrQualityDefinition,
  type ArrQualityProfile,
  type ArrSeries,
  CustomFormatSchema,
  EpisodeFileSchema,
  EpisodeSchema,
  IndexerSchema,
  MovieSchema,
  QualityDefinitionSchema,
  QualityProfileSchema,
  RootFolderSchema,
  SeriesSchema,
  SystemStatusSchema,
} from './arr.js';
import {
  type ArrClient,
  type ArrClientOptions,
  ArrRequestError,
  createArrClient,
} from './client.js';

/** A file one of the apps has, with the episodes it holds. A film's file holds none. */
export interface SourceFile {
  path: string;
  sizeBytes: number;
  quality?: string | undefined;
  releaseGroup?: string | undefined;
  episodes: { seasonNumber: number; episodeNumber: number }[];
}

/** What Radarr or Sonarr has that the import uses. */
export interface LibraryApp {
  profiles: ArrQualityProfile[];
  definitions: ArrQualityDefinition[];
  rootFolders: string[];
  customFormats: ArrCustomFormat[];
}

export interface RadarrData extends LibraryApp {
  movies: ArrMovie[];
}

export interface SonarrData extends LibraryApp {
  series: ArrSeries[];
  /** By series id. Only read when files are recorded. */
  files: Map<number, SourceFile[]>;
}

export interface SourceStatus {
  app: ArrApp;
  ok: boolean;
  message?: string;
}

export interface Sources {
  statuses: SourceStatus[];
  radarr?: RadarrData;
  sonarr?: SonarrData;
  prowlarr?: { indexers: ArrIndexer[] };
}

const appNames: Record<ArrApp, string> = {
  radarr: 'Radarr',
  sonarr: 'Sonarr',
  prowlarr: 'Prowlarr',
};

/** Items the schema doesn't fit are left out, so one odd entry doesn't stop the import. */
const listOf = async <T>(client: ArrClient, schema: z.ZodType<T>, path: string, query = {}) => {
  const answer = await client.get(path, query);
  if (!Array.isArray(answer)) throw new ArrRequestError(`${path} did not answer with a list`);
  return answer.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
};

/** Checks the address is the app it should be, and gives its version. */
const checkApp = async (client: ArrClient, app: ArrApp, apiVersion: string) => {
  const status = SystemStatusSchema.safeParse(await client.get(`api/${apiVersion}/system/status`));
  if (!status.success) throw new ArrRequestError(`That is not ${appNames[app]}`);
  const { appName, version } = status.data;
  if (appName !== undefined && appName.toLowerCase() !== app) {
    throw new ArrRequestError(`That is ${appName}, not ${appNames[app]}`);
  }
  return version;
};

const fileQuality = (file: { quality?: { quality: { name: string } } | undefined }) =>
  file.quality?.quality.name;

const readLibraryApp = async (client: ArrClient): Promise<LibraryApp> => ({
  profiles: await listOf(client, QualityProfileSchema, 'api/v3/qualityprofile'),
  definitions: await listOf(client, QualityDefinitionSchema, 'api/v3/qualitydefinition'),
  rootFolders: (await listOf(client, RootFolderSchema, 'api/v3/rootfolder')).map(
    ({ path }) => path,
  ),
  // Sonarr v3 has no custom formats.
  customFormats: await listOf(client, CustomFormatSchema, 'api/v3/customformat').catch(
    (error: unknown) => {
      if (error instanceof ArrRequestError && error.status === 404) return [];
      throw error;
    },
  ),
});

const readRadarr = async (client: ArrClient): Promise<RadarrData> => ({
  ...(await readLibraryApp(client)),
  movies: await listOf(client, MovieSchema, 'api/v3/movie'),
});

const readSonarr = async (client: ArrClient, recordFiles: boolean): Promise<SonarrData> => {
  const library = await readLibraryApp(client);
  const series = await listOf(client, SeriesSchema, 'api/v3/series');
  const files = new Map<number, SourceFile[]>();
  if (recordFiles) {
    // One series at a time, to go easy on the app.
    for (const show of series) {
      if (show.seriesType === 'anime' || show.statistics?.episodeFileCount === 0) continue;
      const query = { seriesId: show.id };
      const episodeFiles = await listOf(client, EpisodeFileSchema, 'api/v3/episodefile', query);
      if (episodeFiles.length === 0) continue;
      const episodes = await listOf(client, EpisodeSchema, 'api/v3/episode', query);
      files.set(
        show.id,
        episodeFiles.map((file) => ({
          path: file.path,
          sizeBytes: file.size,
          quality: fileQuality(file),
          releaseGroup: file.releaseGroup ?? undefined,
          episodes: episodes
            .filter(({ episodeFileId }) => episodeFileId === file.id)
            .map(({ seasonNumber, episodeNumber }) => ({ seasonNumber, episodeNumber })),
        })),
      );
    }
  }
  return { ...library, series, files };
};

/** Films' files come with the films. */
export const movieFile = (movie: ArrMovie): SourceFile | undefined =>
  movie.movieFile && {
    path: movie.movieFile.path,
    sizeBytes: movie.movieFile.size,
    quality: fileQuality(movie.movieFile),
    releaseGroup: movie.movieFile.releaseGroup ?? undefined,
    episodes: [],
  };

export interface ReadOptions extends ArrClientOptions {
  recordFiles?: boolean;
}

/** Reads each app with GET requests only. An app that can't be read says why, and is left out. */
export const readSources = async (
  connections: readonly ArrConnection[],
  { recordFiles = false, ...clientOptions }: ReadOptions = {},
): Promise<Sources> => {
  const sources: Sources = { statuses: [] };
  for (const connection of connections) {
    const { app } = connection;
    const name = appNames[app];
    try {
      const client = createArrClient(connection, clientOptions);
      const version = await checkApp(client, app, app === 'prowlarr' ? 'v1' : 'v3');
      let count: string;
      if (app === 'radarr') {
        sources.radarr = await readRadarr(client);
        count = `${String(sources.radarr.movies.length)} films`;
      } else if (app === 'sonarr') {
        sources.sonarr = await readSonarr(client, recordFiles);
        count = `${String(sources.sonarr.series.length)} series`;
      } else {
        sources.prowlarr = { indexers: await listOf(client, IndexerSchema, 'api/v1/indexer') };
        count = `${String(sources.prowlarr.indexers.length)} indexers`;
      }
      sources.statuses.push({ app, ok: true, message: `${name} ${version}, ${count}` });
    } catch (error) {
      if (!(error instanceof ArrRequestError)) throw error;
      sources.statuses.push({ app, ok: false, message: error.message });
    }
  }
  return sources;
};
