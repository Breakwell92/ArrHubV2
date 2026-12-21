import { isAbsolute, join } from 'node:path';
import { PluginError, problemTypes } from '@arrhub/contracts';
import type { MetadataProvider, Title } from '@arrhub/contracts';
import {
  AnimeMappingStore,
  animeNumbering,
  animeStatus,
  createAnimeModule,
  fetchAnimeEpisodes,
  lookUpAnime,
  newAnime,
} from '@arrhub/media-anime';
import { defaultPreference } from '@arrhub/language';
import { fail } from '../../../app/problem.js';
import type { JobContext } from '../../../jobs/jobs.js';
import type { Registry } from '../../../registry/registry.js';
import { readLanguageSettings } from '../../language/settings.js';
import { inside, invalid, libraryTitle } from '../kind.js';
import type { AddTitle, LibraryKindFactory } from '../kind.js';
import { localDate } from '../series/today.js';
import { refreshAnime, storeEpisodes } from './refresh.js';

/** How often every anime's episodes are fetched again. */
export const refreshEveryMs = 12 * 60 * 60 * 1000;
/** How often the community mapping from AniList to TVDB numbering is downloaded again. */
export const mappingEveryMs = 7 * 24 * 60 * 60 * 1000;
/** How long after a failed download, with no mapping yet, it is tried again. */
export const mappingRetryMs = 6 * 60 * 60 * 1000;
/** How long after the start a lost copy of the mapping is downloaded again. */
export const mappingStartDelayMs = 60 * 1000;
export const mappingJob = 'anime.mapping';
/** How long after the start an anime added before formats were kept is asked about. */
export const formatsStartDelayMs = 30 * 1000;
export const formatsJob = 'anime.formats';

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
export const animeLibrary: LibraryKindFactory = ({ registry, database, config, jobs, log }) => {
  // The last good copy is kept in the data folder, so a restart needs no download.
  const mapping = new AnimeMappingStore({ directory: join(config.dataDir, 'cache') });
  try {
    mapping.load();
  } catch (error) {
    log.warn({ err: error }, 'the anime mapping could not be read, so it will be downloaded again');
  }
  const module = createAnimeModule({ metadata: aniListFrom(registry), mapping });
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
      const numbering = await animeNumbering(module.metadata, found, {}, mapping.current());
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

  const refresh =
    (list: () => Title[]) =>
    async ({ signal, log }: JobContext) => {
      if (!registry.metadata.get('anilist')) {
        log.debug('AniList is not set up, so anime are not refreshed');
        return;
      }
      for (const anime of list()) {
        signal.throwIfAborted();
        try {
          await refreshAnime(database, module.metadata, anime, { signal }, mapping.current());
        } catch (error) {
          if (signal.aborted) throw error;
          log.warn({ err: error, titleId: anime.id }, 'an anime could not be refreshed');
        }
      }
    };
  const all = () => database.titles.list({ mediaType: 'anime' });
  const withoutFormat = () => all().filter(({ format }) => format === undefined);
  jobs.every(refreshEveryMs, { name: 'anime.refresh', run: refresh(all) });
  // Until its format is known, an anime film is listed with the TV shows. Don't wait 12 hours.
  if (withoutFormat().length > 0) {
    jobs.once({ name: formatsJob, run: refresh(withoutFormat) }, formatsStartDelayMs);
  }

  // Wrong numbering is a common reason anime is missed or imported as the wrong episode.
  const refreshMapping = async ({ signal, log: jobLog }: JobContext) => {
    try {
      const fresh = await mapping.refresh(signal);
      jobLog.info({ anime: fresh.size }, 'the anime mapping was refreshed');
    } catch (error) {
      if (signal.aborted) throw error;
      const kept = mapping.current() !== undefined;
      jobLog.warn(
        { err: error },
        kept
          ? 'the anime mapping could not be refreshed, so the last copy is kept'
          : 'the anime mapping could not be fetched, so anime are numbered by their prequels',
      );
      if (!kept) jobs.once({ name: `${mappingJob}.retry`, run: refreshMapping }, mappingRetryMs);
    }
  };
  jobs.every(mappingEveryMs, { name: mappingJob, run: refreshMapping });
  // The weekly run would wait for its time, though the copy it kept is gone or unreadable.
  if (!mapping.current() && jobs.lastRunAt(mappingJob) !== undefined) {
    jobs.once({ name: `${mappingJob}.retry`, run: refreshMapping }, mappingStartDelayMs);
  }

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
