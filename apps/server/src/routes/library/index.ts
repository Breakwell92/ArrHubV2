import { rm, rmdir } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import {
  DownloadItemStatusSchema,
  keepsTitleFolder,
  libraryRoutes,
  librarySectionOf,
  mergePatch,
  TitleSchema,
} from '@arrhub/contracts';
import type { MediaType, SearchTarget, Title } from '@arrhub/contracts';
import { OrchestratorError } from '@arrhub/search';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { refuseFolders, shownTo } from './hide-folders.js';
import { orchestratorOf } from '../search/orchestrator.js';
import { readSettings } from '../settings/general.js';
import { animeLibrary } from './anime/index.js';
import { filmLibrary } from './film/index.js';
import { gamesLibrary } from './games/index.js';
import { musicLibrary } from './music/index.js';
import { seriesLibrary } from './series/index.js';
import { inside, invalid, libraryTitle } from './kind.js';
import type { LibraryKind, LibraryKindFactory } from './kind.js';

/** The media types the library serves. Each type adds its own here. */
const kinds: Partial<Record<MediaType, LibraryKindFactory>> = {
  film: filmLibrary,
  series: seriesLibrary,
  anime: animeLibrary,
  game: gamesLibrary,
  music: musicLibrary,
};

// What the queue shows: everything on its way until it is imported.
const inQueue = DownloadItemStatusSchema.options.filter((status) => status !== 'imported');

const sortValue = {
  title: (title: Title) => (title.sortTitle ?? title.title).toLowerCase(),
  year: (title: Title) => title.year ?? 0,
  createdAt: (title: Title) => title.createdAt,
};

/**
 * Deletes a title's files, and the folders they leave empty, but never the root folder or a media
 * root. A file outside every media root is left alone, so a wrong path can't delete anything else.
 */
const deleteFiles = async (
  paths: readonly string[],
  rootFolder: string | undefined,
  mediaRoots: readonly string[],
) => {
  const keep = [...mediaRoots, ...(rootFolder === undefined ? [] : [rootFolder])].map((folder) =>
    resolve(folder),
  );
  for (const path of paths.filter((file) => isAbsolute(file))) {
    if (!mediaRoots.some((root) => inside(root, path) && resolve(root) !== resolve(path))) continue;
    await rm(path, { force: true });
    const folder = dirname(path);
    if (keep.includes(resolve(folder))) continue;
    // Fails, as it should, while the folder still holds something.
    await rmdir(folder).catch(() => undefined);
  }
};

/**
 * The library of every media type behind one set of routes. Each route finds the title's kind
 * and lets it do what is particular to that type.
 */
export const createLibraryFeature = (
  options: {
    /** Starts the search for a title added with searchNow. By default the automatic search. */
    search?: (target: SearchTarget) => void;
  } = {},
): Feature =>
  defineFeature((context) => {
    const { route, database } = context;
    const searchFor =
      options.search ??
      ((target: SearchTarget) => {
        orchestratorOf(context).startAutomatic(target);
      });
    const served = new Map<MediaType, LibraryKind>();
    for (const [mediaType, factory] of Object.entries(kinds) as [MediaType, LibraryKindFactory][]) {
      served.set(mediaType, factory(context, { search: searchFor }));
    }

    const kindOf = (mediaType: MediaType) =>
      served.get(mediaType) ?? fail(501, `The ${mediaType} library is not built yet`);
    const titleOf = (titleId: Title['id']) =>
      database.titles.get(titleId) ?? fail(404, 'No such title');

    /** A title's own folder: a whole path inside a media root, for a type with one per title. */
    const checkFolder = (mediaType: MediaType, folder: string) => {
      if (!keepsTitleFolder(mediaType)) {
        invalid('body.folder', `a ${mediaType} title has no folder of its own`);
      }
      if (!isAbsolute(folder)) invalid('body.folder', 'must be an absolute path');
      const { mediaRoots } = context.config;
      if (
        mediaRoots.length > 0 &&
        !mediaRoots.some((root) => inside(root, folder) && resolve(root) !== resolve(folder))
      ) {
        invalid('body.folder', 'must be inside one of the media roots');
      }
    };

    /** Fetches what each kind fills in for these titles, such as games' names from IGDB. */
    const warm = async (titles: readonly Title[]) => {
      for (const [mediaType, kind] of served) {
        const own = titles.filter((title) => title.mediaType === mediaType);
        if (own.length > 0) await kind.warm?.(own);
      }
    };

    // Sorted and searched by what is shown, so games by IGDB's names.
    route(libraryRoutes.list).handle(async ({ query }, request) => {
      const search = query.search?.toLowerCase();
      const downloading = new Set(
        database.downloads.list({ statuses: inQueue }).map(({ titleId }) => titleId),
      );
      const stored = database.titles.list();
      await warm(stored);
      const items = stored
        .flatMap((title) => {
          const kind = served.get(title.mediaType);
          if (!kind) return [];
          const shown = kind.show?.(title) ?? title;
          return [
            {
              ...libraryTitle(context, shown, kind.status(title)),
              downloading: downloading.has(title.id),
            },
          ];
        })
        .filter(
          (title) =>
            (query.mediaType === undefined || query.mediaType.includes(title.mediaType)) &&
            (query.section === undefined || query.section === librarySectionOf(title)) &&
            (query.status === undefined || query.status.includes(title.status)) &&
            (query.monitored === undefined || query.monitored === title.monitored) &&
            (query.downloading === undefined || query.downloading === title.downloading) &&
            (search === undefined ||
              [title.title, title.originalTitle, ...title.alternativeTitles].some((name) =>
                name?.toLowerCase().includes(search),
              )),
        );
      const field = query.sort.replace(/^-/, '') as keyof typeof sortValue;
      const direction = query.sort.startsWith('-') ? -1 : 1;
      const sorted = items.toSorted((left, right) => {
        const a = sortValue[field](left);
        const b = sortValue[field](right);
        return a === b ? 0 : (a < b ? -1 : 1) * direction;
      });
      const { page, pageSize } = query;
      const shown = sorted.slice((page - 1) * pageSize, page * pageSize);
      return {
        items: shown.map((title) => shownTo(request, title)),
        total: items.length,
      };
    });

    route(libraryRoutes.get).handle(async ({ params }, request) => {
      const title = titleOf(params.titleId);
      const kind = kindOf(title.mediaType);
      await kind.warm?.([title]);
      const detail = kind.detail(title);
      return shownTo(request, detail);
    });

    // Without a profile, the media type's default from the settings, if it still exists. With
    // searchNow, a monitored title is searched for at once, in the background. A search that can't
    // start doesn't undo the add: the wanted search tries again later.
    // Without a root folder or a media folder for its type, the title is still added, with a
    // warning, as nothing can be imported for it until a folder is chosen.
    route(libraryRoutes.add).handle(async ({ body }, request) => {
      refuseFolders(request, body);
      const settings = readSettings(database);
      const fallback = settings.defaultQualityProfiles[body.mediaType];
      const qualityProfileId =
        body.qualityProfileId ??
        (fallback && database.qualityProfiles.get(fallback) ? fallback : undefined);
      const { folder, ...rest } = body;
      if (folder !== undefined) checkFolder(body.mediaType, folder);
      const kind = kindOf(body.mediaType);
      let added = await kind.add({
        ...rest,
        ...(qualityProfileId !== undefined && { qualityProfileId }),
      });
      if (folder !== undefined) {
        const kept = database.titles.update(added.id, { folder });
        if (kept) added = kind.detail(kept);
      }
      if (body.searchNow === true && added.monitored) {
        try {
          searchFor({ titleId: added.id });
        } catch (error) {
          if (!(error instanceof OrchestratorError)) throw error;
          context.log.warn({ err: error, titleId: added.id }, 'could not search for the new title');
        }
      }
      const noFolder =
        added.rootFolder === undefined &&
        !settings.mediaFolders.some(({ mediaType }) => mediaType === body.mediaType);
      const shown = shownTo(request, added);
      return noFolder ? { ...shown, warning: 'no_media_folder' as const } : shown;
    });

    route(libraryRoutes.update).handle(async ({ params, body }, request) => {
      refuseFolders(request, body);
      const current = titleOf(params.titleId);
      const kind = kindOf(current.mediaType);
      await kind.warm?.([current]);
      const next = TitleSchema.parse(mergePatch(current, body));
      if (body.folder !== undefined && body.folder !== null) {
        checkFolder(current.mediaType, body.folder);
      }
      if (
        next.qualityProfileId !== undefined &&
        !database.qualityProfiles.get(next.qualityProfileId)
      ) {
        invalid('body.qualityProfileId', 'no such quality profile');
      }
      const saved =
        database.titles.update(current.id, {
          monitored: next.monitored,
          waitForMatch: next.waitForMatch,
          qualityProfileId: next.qualityProfileId ?? null,
          folder: next.folder ?? null,
        }) ?? fail(404, 'No such title');
      return shownTo(request, kind.detail(saved));
    });

    route(libraryRoutes.remove).handle(async ({ params, query }) => {
      const title = titleOf(params.titleId);
      const files = database.files.listByTitle(title.id).map(({ path }) => path);
      if (!database.titles.delete(title.id)) fail(404, 'No such title');
      if (query.deleteFiles === true)
        await deleteFiles(files, title.rootFolder, context.config.mediaRoots);
    });
  });

export default createLibraryFeature();
