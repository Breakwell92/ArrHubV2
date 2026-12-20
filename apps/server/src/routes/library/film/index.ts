import { isAbsolute, relative, resolve } from 'node:path';
import { PluginError, problemTypes } from '@arrhub/contracts';
import type { MetadataProvider, MetadataTitle, Title } from '@arrhub/contracts';
import { createFilmModule, filmStatus, lookUpFilm, newFilm } from '@arrhub/media-film';
import type { Registry } from '../../../registry/registry.js';
import { fail } from '../../../app/problem.js';
import { invalid, libraryTitle } from '../kind.js';
import type { AddTitle, LibraryKindFactory } from '../kind.js';

/**
 * TMDB as registered when it is asked, since the TMDB feature loads after this one, and only when
 * there is a key.
 */
const tmdbFrom = (registry: Registry): MetadataProvider => {
  const provider = () =>
    registry.metadata.get('tmdb') ??
    (() => {
      throw new PluginError('auth', 'There is no TMDB key, so films cannot be looked up');
    })();
  return {
    id: 'tmdb',
    search: async (query, options) => provider().search(query, options),
    get: async (ref, options) => provider().get(ref, options),
    getChildren: async (ref, options) => provider().getChildren(ref, options),
    discover: async (request, options) => provider().discover(request, options),
  };
};

const inside = (root: string, path: string) => {
  const between = relative(resolve(root), resolve(path));
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
};

/** Films: the Radarr part of the library. Registers the film module. */
export const filmLibrary: LibraryKindFactory = ({ registry, database, config }) => {
  const module = createFilmModule({ metadata: tmdbFrom(registry) });
  registry.mediaTypes.register(module);

  const status = (title: Title) => filmStatus(title, database.files.listByTitle(title.id).length);

  const alreadyAdded = (ids: AddTitle['externalIds']) => {
    const known = (['tmdb', 'imdb'] as const).flatMap((source) => {
      const id = ids[source];
      return id === undefined ? [] : database.titles.listByExternalId('film', source, id);
    });
    const [first] = known;
    if (first) fail(409, `${first.title} is already in the library`, problemTypes.alreadyInLibrary);
  };

  const lookUp = async (ids: AddTitle['externalIds']): Promise<MetadataTitle> => {
    try {
      return (await lookUpFilm(module.metadata, ids)) ?? fail(404, 'No such film');
    } catch (error) {
      if (!(error instanceof PluginError)) throw error;
      if (error.kind === 'not_found') fail(404, 'No such film');
      return fail(error.kind === 'unreachable' ? 502 : 503, error.message);
    }
  };

  const checkRootFolder = (folder: string) => {
    if (!isAbsolute(folder)) invalid('body.rootFolder', 'must be an absolute path');
    if (config.mediaRoots.length > 0 && !config.mediaRoots.some((root) => inside(root, folder))) {
      invalid('body.rootFolder', 'must be inside one of the media roots');
    }
  };

  const detail = (title: Title) => {
    const files = database.files.listByTitle(title.id);
    return {
      ...libraryTitle(database, title, filmStatus(title, files.length)),
      seasons: [],
      episodes: [],
      files,
    };
  };

  return {
    status,
    detail,
    add: async (body) => {
      const { externalIds, qualityProfileId, rootFolder } = body;
      if (externalIds.tmdb === undefined && externalIds.imdb === undefined) {
        invalid('body.externalIds', 'a film needs a TMDB or IMDb id');
      }
      if (qualityProfileId !== undefined && !database.qualityProfiles.get(qualityProfileId)) {
        invalid('body.qualityProfileId', 'no such quality profile');
      }
      if (rootFolder !== undefined) checkRootFolder(rootFolder);
      alreadyAdded(externalIds);

      const found = await lookUp(externalIds);
      const languagePreference =
        body.languagePreference ?? database.settings.getLanguage()?.libraryDefault;
      // Checked again with every id TMDB knows, in one go with the write.
      const film = database.transaction(() => {
        alreadyAdded(found.externalIds);
        return database.titles.create(
          newFilm(found, {
            ...(body.monitored !== undefined && { monitored: body.monitored }),
            ...(qualityProfileId !== undefined && { qualityProfileId }),
            ...(rootFolder !== undefined && { rootFolder }),
            ...(languagePreference !== undefined && { languagePreference }),
          }),
        );
      });
      return detail(film);
    },
  };
};
