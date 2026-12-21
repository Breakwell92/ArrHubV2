import { isAbsolute } from 'node:path';
import { canDescribeGames, gameRoutes, PluginError, problemTypes } from '@arrhub/contracts';
import type {
  GamePlatform,
  MetadataGameDescriber,
  MetadataProvider,
  MetadataTitle,
  Title,
} from '@arrhub/contracts';
import { defaultPreference } from '@arrhub/language';
import { createGamesModule, lookUpGame, newGame, platformsOnOffer } from '@arrhub/media-games';
import { fail } from '../../../app/problem.js';
import { readLanguageSettings } from '../../language/settings.js';
import type { Registry } from '../../../registry/registry.js';
import { inside, invalid, libraryTitle } from '../kind.js';
import type { AddTitle, LibraryKindFactory } from '../kind.js';
import { gameCategoryRoutes } from './categories.js';
import { gameLibraryStatus, platformStates, wantedPlatforms } from './status.js';

/*
 * IGDB data is for showing games in the app and choosing platforms. Like TMDB's, none of it goes to
 * a model: matcher reasons name only the release and ArrHub's own platform names.
 */

/** IGDB as registered when it is asked, since its feature loads after this one. */
const igdbFrom = (registry: Registry): MetadataProvider & MetadataGameDescriber => {
  const provider = () =>
    registry.metadata.get('igdb') ??
    (() => {
      throw new PluginError(
        'auth',
        'There is no IGDB client id and secret, so games cannot be looked up',
      );
    })();
  return {
    id: 'igdb',
    search: async (query, options) => provider().search(query, options),
    get: async (ref, options) => provider().get(ref, options),
    getChildren: async (ref, options) => provider().getChildren(ref, options),
    discover: async (request, options) => provider().discover(request, options),
    game: async (ref, options) => {
      const found = provider();
      return canDescribeGames(found) ? found.game(ref, options) : undefined;
    },
  };
};

/** Games: each wanted on the platforms chosen, and searched for one platform at a time. */
export const gamesLibrary: LibraryKindFactory = (context) => {
  const { registry, database, config, route } = context;
  const module = createGamesModule({
    metadata: igdbFrom(registry),
    platformsOf: (title) => platformStates(database, title),
  });
  registry.mediaTypes.register(module);
  gameCategoryRoutes(context);

  const detail = (title: Title) => ({
    ...libraryTitle({ database, config }, title, gameLibraryStatus(database, title)),
    seasons: [],
    episodes: [],
    files: database.files.listByTitle(title.id),
    platforms: wantedPlatforms(platformStates(database, title)),
  });

  const alreadyAdded = (igdb: string | undefined) => {
    const [first] =
      igdb === undefined ? [] : database.titles.listByExternalId('game', 'igdb', igdb);
    if (first) fail(409, `${first.title} is already in the library`, problemTypes.alreadyInLibrary);
  };

  const asProblem = (error: unknown): never => {
    if (!(error instanceof PluginError)) throw error;
    if (error.kind === 'not_found') fail(404, 'No such game');
    return fail(error.kind === 'unreachable' ? 502 : 503, error.message);
  };

  const lookUp = async (
    ids: AddTitle['externalIds'],
    chosen: readonly GamePlatform[] | undefined,
  ): Promise<{ found: MetadataTitle; platforms: readonly GamePlatform[] }> => {
    try {
      const found = (await lookUpGame(module.metadata, ids)) ?? fail(404, 'No such game');
      if (chosen !== undefined) return { found, platforms: chosen };
      const offered = await platformsOnOffer(module.metadata, ids);
      const [only] = offered;
      if (offered.length !== 1 || only === undefined) {
        return invalid('body.platforms', 'choose the platforms to want this game on');
      }
      return { found, platforms: [only] };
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

  route(gameRoutes.setPlatforms).handle(({ params, body }) => {
    const title = database.titles.get(params.titleId) ?? fail(404, 'No such title');
    if (title.mediaType !== 'game') invalid('params.titleId', 'only a game has platforms');
    database.gamePlatforms.set(
      title.id,
      body.platforms.map(({ platform, monitored }) => ({ platform, monitored: monitored ?? true })),
    );
    return detail(title);
  });

  return {
    status: (title) => gameLibraryStatus(database, title),
    detail,
    add: async (body) => {
      const { externalIds, qualityProfileId, rootFolder } = body;
      if (externalIds.igdb === undefined) invalid('body.externalIds', 'a game needs an IGDB id');
      if (qualityProfileId !== undefined && !database.qualityProfiles.get(qualityProfileId)) {
        invalid('body.qualityProfileId', 'no such quality profile');
      }
      if (rootFolder !== undefined) checkRootFolder(rootFolder);
      alreadyAdded(externalIds.igdb);

      const { found, platforms } = await lookUp(externalIds, body.platforms);
      // The library's default, as for films and shows: the language engine reads game releases.
      const languagePreference =
        body.languagePreference ?? defaultPreference('game', readLanguageSettings(database));
      const game = database.transaction(() => {
        alreadyAdded(found.externalIds.igdb);
        const created = database.titles.create(
          newGame(found, {
            ...(body.monitored !== undefined && { monitored: body.monitored }),
            ...(qualityProfileId !== undefined && { qualityProfileId }),
            ...(rootFolder !== undefined && { rootFolder }),
            languagePreference,
          }),
        );
        database.gamePlatforms.set(
          created.id,
          platforms.map((platform) => ({ platform, monitored: true })),
        );
        return created;
      });
      return detail(game);
    },
  };
};
