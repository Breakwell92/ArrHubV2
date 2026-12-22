import { isAbsolute } from 'node:path';
import { libraryRoutes, PluginError, problemTypes } from '@arrhub/contracts';
import type { MetadataProvider, MetadataTitle, Title } from '@arrhub/contracts';
import { animeStatus } from '@arrhub/media-anime';
import {
  createSeriesModule,
  fetchSeasons,
  lookUpSeries,
  newSeries,
  seasonsToStore,
  seriesStatus,
} from '@arrhub/media-series';
import { defaultPreference } from '@arrhub/language';
import { fail } from '../../../app/problem.js';
import type { Registry } from '../../../registry/registry.js';
import { readLanguageSettings } from '../../language/settings.js';
import { shownTo } from '../hide-folders.js';
import { inside, invalid, libraryTitle } from '../kind.js';
import type { AddTitle, LibraryKindFactory } from '../kind.js';
import { refreshSeasons } from './refresh.js';
import { localDate } from './today.js';

/** How often every series' seasons and episodes are fetched again. */
export const refreshEveryMs = 12 * 60 * 60 * 1000;
const ids = ['tmdb', 'tvdb', 'imdb'] as const;

/**
 * TMDB as registered when it is asked, since the TMDB feature loads after this one, and only when
 * there is a key.
 */
const tmdbFrom = (registry: Registry): MetadataProvider => {
  const provider = () =>
    registry.metadata.get('tmdb') ??
    (() => {
      throw new PluginError('auth', 'There is no TMDB key, so series cannot be looked up');
    })();
  return {
    id: 'tmdb',
    search: async (query, options) => provider().search(query, options),
    get: async (ref, options) => provider().get(ref, options),
    getChildren: async (ref, options) => provider().getChildren(ref, options),
    discover: async (request, options) => provider().discover(request, options),
  };
};

/** Answers a provider's failure as the film library does. */
const asProblem = (error: unknown): never => {
  if (!(error instanceof PluginError)) throw error;
  if (error.kind === 'not_found') fail(404, 'No such series');
  return fail(error.kind === 'unreachable' ? 502 : 503, error.message);
};

/**
 * Live-action series: the Sonarr part of the library. Registers the series module, the season and
 * episode monitoring routes, which anime uses too, and a job that refreshes seasons and episodes
 * from TMDB.
 */
export const seriesLibrary: LibraryKindFactory = ({ registry, database, config, jobs, route }) => {
  const module = createSeriesModule({ metadata: tmdbFrom(registry) });
  registry.mediaTypes.register(module);

  const episodesWithFiles = (title: Title) =>
    new Set(database.files.listByTitle(title.id).flatMap((file) => file.episodeIds));
  const status = (title: Title) =>
    seriesStatus(
      title,
      database.episodes.listByTitle(title.id),
      episodesWithFiles(title),
      localDate(),
    );

  /** A series, or an anime after a monitoring change, with its seasons, episodes and files. */
  const detail = (title: Title) => {
    const episodes = database.episodes.listByTitle(title.id);
    const files = database.files.listByTitle(title.id);
    const withFiles = new Set(files.flatMap((file) => file.episodeIds));
    const statusOf = title.mediaType === 'anime' ? animeStatus : seriesStatus;
    return {
      ...libraryTitle(
        { database, config },
        title,
        statusOf(title, episodes, withFiles, localDate()),
      ),
      seasons: database.seasons.listByTitle(title.id),
      episodes,
      files,
    };
  };

  const alreadyAdded = (externalIds: AddTitle['externalIds']) => {
    const [first] = ids.flatMap((source) => {
      const id = externalIds[source];
      return id === undefined ? [] : database.titles.listByExternalId('series', source, id);
    });
    if (first) fail(409, `${first.title} is already in the library`, problemTypes.alreadyInLibrary);
  };

  const lookUp = async (externalIds: AddTitle['externalIds']) => {
    try {
      const found: MetadataTitle =
        (await lookUpSeries(module.metadata, externalIds)) ?? fail(404, 'No such series');
      return { found, children: await fetchSeasons(module.metadata, found.externalIds) };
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

  /** A series or anime, or 404. Anime seasons are its AniList entries, numbered after prequels. */
  const titleWithSeasons = (titleId: Title['id']) => {
    const title = database.titles.get(titleId) ?? fail(404, 'No such title');
    if (title.mediaType !== 'series' && title.mediaType !== 'anime') fail(404, 'No such title');
    return title;
  };

  route(libraryRoutes.setSeasonMonitored).handle(({ params, body }, request) => {
    const title = titleWithSeasons(params.titleId);
    const season = database.seasons.get(params.seasonId);
    if (season?.titleId !== title.id) return fail(404, 'No such season');
    database.transaction(() => {
      database.seasons.setMonitored(season.id, body.monitored);
      const episodes = database.episodes
        .listByTitle(title.id)
        .filter((episode) => episode.seasonNumber === season.seasonNumber);
      database.episodes.setMonitored(
        episodes.map(({ id }) => id),
        body.monitored,
      );
    });
    return shownTo(request, detail(title));
  });

  route(libraryRoutes.setEpisodeMonitored).handle(({ params, body }, request) => {
    const title = titleWithSeasons(params.titleId);
    const episode = database.episodes.get(params.episodeId);
    if (episode?.titleId !== title.id) return fail(404, 'No such episode');
    database.episodes.setMonitored([episode.id], body.monitored);
    return shownTo(request, detail(title));
  });

  jobs.every(refreshEveryMs, {
    name: 'series.refresh',
    run: async ({ signal, log }) => {
      if (!registry.metadata.get('tmdb')) {
        log.debug('no TMDB key, so series are not refreshed');
        return;
      }
      for (const series of database.titles.list({ mediaType: 'series' })) {
        signal.throwIfAborted();
        try {
          await refreshSeasons(database, module.metadata, series, { signal });
        } catch (error) {
          if (signal.aborted) throw error;
          log.warn({ err: error, titleId: series.id }, 'a series could not be refreshed');
        }
      }
    },
  });

  return {
    status,
    detail,
    add: async (body) => {
      const { externalIds, qualityProfileId, rootFolder } = body;
      if (ids.every((source) => externalIds[source] === undefined)) {
        invalid('body.externalIds', 'a series needs a TMDB, TVDB or IMDb id');
      }
      if (qualityProfileId !== undefined && !database.qualityProfiles.get(qualityProfileId)) {
        invalid('body.qualityProfileId', 'no such quality profile');
      }
      if (rootFolder !== undefined) checkRootFolder(rootFolder);
      alreadyAdded(externalIds);

      const { found, children } = await lookUp(externalIds);
      const languagePreference =
        body.languagePreference ??
        defaultPreference(body.mediaType, readLanguageSettings(database));
      const monitored = body.monitored ?? true;
      // Checked again with every id TMDB knows, in one go with the writes.
      const series = database.transaction(() => {
        alreadyAdded(found.externalIds);
        const created = database.titles.create(
          newSeries(found, {
            monitored,
            ...(qualityProfileId !== undefined && { qualityProfileId }),
            ...(rootFolder !== undefined && { rootFolder }),
            languagePreference,
          }),
        );
        if (children) {
          const plan = seasonsToStore(children, monitored);
          database.seasons.upsert(created.id, plan.seasons);
          database.episodes.upsert(created.id, plan.episodes);
        }
        return created;
      });
      return detail(series);
    },
  };
};
