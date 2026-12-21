import { isAbsolute } from 'node:path';
import { PluginError, problemTypes } from '@arrhub/contracts';
import type { MetadataProvider, Title } from '@arrhub/contracts';
import {
  animeNumbering,
  animeStatus,
  createAnimeModule,
  fetchAnimeEpisodes,
  lookUpAnime,
  newAnime,
} from '@arrhub/media-anime';
import { defaultPreference } from '@arrhub/language';
import { fail } from '../../../app/problem.js';
import type { Registry } from '../../../registry/registry.js';
import { readLanguageSettings } from '../../language/settings.js';
import { inside, invalid, libraryTitle } from '../kind.js';
import type { AddTitle, LibraryKindFactory } from '../kind.js';
import { localDate } from '../series/today.js';
import { refreshAnime, storeEpisodes } from './refresh.js';

/** How often every anime's episodes are fetched again. */
export const refreshEveryMs = 12 * 60 * 60 * 1000;

/** AniList as registered when it is asked, since the AniList feature loads after this one. */
const aniListFrom = (registry: Registry): MetadataProvider => {
  const provider = () =>
    registry.metadata.get('anilist') ??
    (() => {
      throw new PluginError('unreachable', 'AniList is not set up, so anime cannot be looked up');
    })();
  return {
    id: 'anilist',
    search: async (query, options) => provider().search(query, options),
    get: async (ref, options) => provider().get(ref, options),
    getChildren: async (ref, options) => provider().getChildren(ref, options),
    discover: async (request, options) => provider().discover(request, options),
  };
};

const asProblem = (error: unknown): never => {
  if (!(error instanceof PluginError)) throw error;
  if (error.kind === 'not_found') fail(404, 'No such anime');
  return fail(error.kind === 'unreachable' ? 502 : 503, error.message);
};

/**
 * Anime from AniList, each AniList entry its own title, with episodes numbered after its
 * prequels. Registers the anime module and a job that refreshes episodes from AniList. Season and
 * episode monitoring use the series kind's routes, which serve anime too.
 */
export const animeLibrary: LibraryKindFactory = ({ registry, database, config, jobs }) => {
  const module = createAnimeModule({ metadata: aniListFrom(registry) });
  registry.mediaTypes.register(module);

  const detail = (title: Title) => {
    const episodes = database.episodes.listByTitle(title.id);
    const files = database.files.listByTitle(title.id);
    const withFiles = new Set(files.flatMap((file) => file.episodeIds));
    return {
      ...libraryTitle(
        { database, config },
        title,
        animeStatus(title, episodes, withFiles, localDate()),
      ),
      seasons: database.seasons.listByTitle(title.id),
      episodes,
      files,
    };
  };

  const status = (title: Title) =>
    animeStatus(
      title,
      database.episodes.listByTitle(title.id),
      new Set(database.files.listByTitle(title.id).flatMap((file) => file.episodeIds)),
      localDate(),
    );

  // Only by AniList id: a sequel entry often shares its TVDB id with the first season.
  const alreadyAdded = (anilist: string | undefined) => {
    const [first] =
      anilist === undefined ? [] : database.titles.listByExternalId('anime', 'anilist', anilist);
    if (first) fail(409, `${first.title} is already in the library`, problemTypes.alreadyInLibrary);
  };

  const lookUp = async (externalIds: AddTitle['externalIds']) => {
    try {
      const found = (await lookUpAnime(module.metadata, externalIds)) ?? fail(404, 'No such anime');
      const numbering = await animeNumbering(module.metadata, found);
      return { found, episodes: await fetchAnimeEpisodes(module.metadata, found, numbering) };
    } catch (error) {
      return asProblem(error);
    }
  };

  const checkRootFolder = (folder: string) => {
    if (!isAbsolute(folder)) invalid('body.rootFolder', 'must be an absolute path');
    if (config.mediaRoots.length > 0 && !config.mediaRoots.some((root) => inside(root, folder))) {
      invalid('body.rootFolder', 'must be inside one of the media roots');
    }
  };

  jobs.every(refreshEveryMs, {
    name: 'anime.refresh',
    run: async ({ signal, log }) => {
      if (!registry.metadata.get('anilist')) {
        log.debug('AniList is not set up, so anime are not refreshed');
        return;
      }
      for (const anime of database.titles.list({ mediaType: 'anime' })) {
        signal.throwIfAborted();
        try {
          await refreshAnime(database, module.metadata, anime, { signal });
        } catch (error) {
          if (signal.aborted) throw error;
          log.warn({ err: error, titleId: anime.id }, 'an anime could not be refreshed');
        }
      }
    },
  });

  return {
    status,
    detail,
    add: async (body) => {
      const { externalIds, qualityProfileId, rootFolder } = body;
      if (externalIds.anilist === undefined) {
        invalid('body.externalIds', 'an anime needs an AniList id');
      }
      if (qualityProfileId !== undefined && !database.qualityProfiles.get(qualityProfileId)) {
        invalid('body.qualityProfileId', 'no such quality profile');
      }
      if (rootFolder !== undefined) checkRootFolder(rootFolder);
      alreadyAdded(externalIds.anilist);

      const { found, episodes } = await lookUp(externalIds);
      const languagePreference =
        body.languagePreference ?? defaultPreference('anime', readLanguageSettings(database));
      const monitored = body.monitored ?? true;
      const anime = database.transaction(() => {
        alreadyAdded(found.externalIds.anilist);
        const created = database.titles.create(
          newAnime(
            found,
            {
              monitored,
              languagePreference,
              ...(qualityProfileId !== undefined && { qualityProfileId }),
              ...(rootFolder !== undefined && { rootFolder }),
            },
            externalIds,
          ),
        );
        if (episodes) storeEpisodes(database, created, episodes);
        return created;
      });
      return detail(anime);
    },
  };
};
