import { join, resolve } from 'node:path';
import { libraryImportRoutes } from '@arrhub/contracts';
import type {
  AddedTitle,
  EpisodeId,
  LibraryImportMediaType,
  LibraryImportResult,
  MetadataResult,
  UnmappedFolder,
} from '@arrhub/contracts';
import type { FastifyRequest } from 'fastify';
import { defineFeature } from '../../app/feature.js';
import type { Feature, FeatureContext } from '../../app/feature.js';
import { readSettings } from '../settings/general.js';
import { episodesOfFile, filmFiles, isExtra, readFolderName, realDisk, topFolder } from './scan.js';
import type { Disk } from './scan.js';

export interface LibraryImportOptions {
  /** For tests: the disk the library folders are on. */
  disk?: Disk;
}

/** How many folders are matched at once, to spare the metadata provider. */
const matchingAtOnce = 4;

type Result = LibraryImportResult['results'][number];

const problemMessage = (body: string, status: number) => {
  try {
    const problem = JSON.parse(body) as { title?: string; detail?: string };
    return problem.detail ?? problem.title ?? `It failed with ${String(status)}`;
  } catch {
    return `It failed with ${String(status)}`;
  }
};

/** Runs `work` over the items, a few at a time, in order. */
const inBatches = async <Item, Answer>(
  items: readonly Item[],
  size: number,
  work: (item: Item) => Promise<Answer>,
): Promise<Answer[]> => {
  const answers: Answer[] = [];
  for (let start = 0; start < items.length; start += size) {
    answers.push(...(await Promise.all(items.slice(start, start + size).map(work))));
  }
  return answers;
};

/**
 * Adds folders that are already in a library folder, but that no title holds, as titles. Their
 * files are recorded where they are: nothing is moved, renamed or deleted. Matching uses the
 * metadata search, the same as adding a title by hand. TMDB data here is for display only.
 */
export const createLibraryImportFeature = ({
  disk = realDisk,
}: LibraryImportOptions = {}): Feature =>
  defineFeature((context: FeatureContext) => {
    const { route, app, database, log } = context;

    /** Calls the server's own routes as the caller, so titles are added exactly as by hand. */
    const caller = (request: FastifyRequest) => {
      const { authorization } = request.headers;
      const headers = authorization === undefined ? {} : { authorization };
      return {
        get: async <T>(url: string): Promise<T | undefined> => {
          const response = await app.inject({ method: 'GET', url, headers });
          return response.statusCode < 400 ? response.json<T>() : undefined;
        },
        remove: async (url: string): Promise<void> => {
          const response = await app.inject({ method: 'DELETE', url, headers });
          if (response.statusCode >= 400) {
            throw new Error(problemMessage(response.body, response.statusCode));
          }
        },
        post: async <T>(url: string, payload: object): Promise<T> => {
          const response = await app.inject({ method: 'POST', url, payload, headers });
          if (response.statusCode >= 400) {
            throw new Error(problemMessage(response.body, response.statusCode));
          }
          return response.json<T>();
        },
      };
    };

    const mediaFolderOf = (mediaType: LibraryImportMediaType) =>
      readSettings(database).mediaFolders.find((folder) => folder.mediaType === mediaType)?.path;

    /** The folders in the media folder that hold a file of any title. */
    const ownedFolders = (mediaFolder: string) => {
      const owned = new Set<string>();
      for (const title of database.titles.list()) {
        for (const file of database.files.listByTitle(title.id)) {
          const top = topFolder(mediaFolder, file.path);
          if (top !== undefined) owned.add(top);
        }
      }
      return owned;
    };

    const unmappedIn = async (mediaFolder: string) => {
      const owned = ownedFolders(mediaFolder);
      const names = await disk.folders(mediaFolder).catch(() => []);
      return names
        .map((name) => ({ name, path: join(mediaFolder, name) }))
        .filter(({ path }) => !owned.has(path));
    };

    route(libraryImportRoutes.unmapped).handle(async ({ query }, request) => {
      const { mediaType } = query;
      const mediaFolder = mediaFolderOf(mediaType);
      if (mediaFolder === undefined) return { folders: [] };
      const { get } = caller(request);
      const folders = await inBatches(
        await unmappedIn(mediaFolder),
        matchingAtOnce,
        async ({ name, path }): Promise<UnmappedFolder> => {
          const files = await disk.videoFiles(path).catch(() => []);
          const { title, year } = readFolderName(mediaType, name);
          const text = year === undefined ? title : `${title} ${String(year)}`;
          const params = new URLSearchParams({ query: text, mediaType });
          const found = await get<{ results: MetadataResult[] }>(
            `/api/metadata/search?${params.toString()}`,
          );
          const [match] = found?.results ?? [];
          return {
            path,
            name,
            title,
            ...(year !== undefined && { year }),
            videoFiles: files.length,
            sizeBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
            ...(match && { match }),
          };
        },
      );
      return { mediaFolder, folders };
    });

    route(libraryImportRoutes.import).handle(async ({ body }, request) => {
      const { mediaType } = body;
      const mediaFolder = mediaFolderOf(mediaType);
      const { post, remove } = caller(request);
      const results: Result[] = [];
      const failed = (path: string, reason: string): Result => ({
        path,
        status: 'failed',
        filesRecorded: 0,
        filesSkipped: 0,
        reason,
      });
      const unmapped =
        mediaFolder === undefined
          ? new Set<string>()
          : new Set((await unmappedIn(mediaFolder)).map(({ path }) => path));

      for (const folder of body.folders) {
        const path = resolve(folder.path);
        if (mediaFolder === undefined) {
          results.push(failed(folder.path, `There is no ${mediaType} media folder`));
          continue;
        }
        if (!unmapped.has(path)) {
          results.push(
            failed(
              folder.path,
              'It is not a folder in the library folder, or a title already holds it',
            ),
          );
          continue;
        }
        let added: AddedTitle | undefined;
        try {
          const files = await disk.videoFiles(path);
          added = await post<AddedTitle>('/api/library', {
            mediaType,
            externalIds: folder.externalIds,
            rootFolder: mediaFolder,
            // New downloads go in this folder, whatever the naming format would call it.
            folder: path,
            monitored: folder.monitored ?? true,
            searchNow: false,
          });
          const titleId = added.id;
          // Worked out before anything is written, so a folder with nothing to record adds nothing.
          const toRecord =
            mediaType === 'film'
              ? filmFiles(path, files).map((file) => ({ file, episodeIds: [] as EpisodeId[] }))
              : files
                  .filter((file) => !isExtra(path, file.path))
                  .map((file) => ({
                    file,
                    episodeIds: episodesOfFile(mediaType, file.path, added?.episodes ?? []),
                  }))
                  .filter(({ episodeIds }) => episodeIds.length > 0)
                  .filter(({ file }) => database.files.findByPath(file.path) === undefined);
          if (toRecord.length === 0) {
            throw new Error(
              mediaType === 'film'
                ? 'It holds no video file to record'
                : 'None of its video files names an episode of this title',
            );
          }
          for (const { file, episodeIds } of toRecord) {
            database.files.create({
              titleId,
              episodeIds,
              path: file.path,
              sizeBytes: file.sizeBytes,
            });
          }
          const recorded = toRecord.length;
          const skipped = files.length - recorded;
          unmapped.delete(path);
          log.info(
            { path, titleId, recorded, skipped },
            'Added a title from a folder already in the library',
          );
          results.push({
            path: folder.path,
            status: 'added',
            titleId,
            filesRecorded: recorded,
            filesSkipped: skipped,
          });
        } catch (error) {
          // A title added for this folder goes again, so the folder is listed as before.
          if (added)
            await remove(`/api/library/${added.id}?deleteFiles=false`).catch(() => undefined);
          results.push(failed(folder.path, error instanceof Error ? error.message : String(error)));
        }
      }
      return { results };
    });
  });

export default createLibraryImportFeature();
