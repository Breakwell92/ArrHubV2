import { isAbsolute } from 'node:path';
import { canDescribeMusic, musicRoutes, PluginError, problemTypes } from '@arrhub/contracts';
import type {
  MetadataMusicDescriber,
  MetadataProvider,
  MusicArtist,
  MusicArtistDetail,
  QualityProfileId,
  Title,
} from '@arrhub/contracts';
import { OrchestratorError } from '@arrhub/search';
import { albumStatus, createMusicModule } from '@arrhub/media-music';
import type { FastifyRequest } from 'fastify';
import type { FeatureContext } from '../../../app/feature.js';
import { fail } from '../../../app/problem.js';
import type { Registry } from '../../../registry/registry.js';
import { readSettings } from '../../settings/general.js';
import { refuseFolders, shownTo } from '../hide-folders.js';
import { inside, invalid, libraryTitle } from '../kind.js';
import type { LibraryKindFactory } from '../kind.js';
import { addArtistAlbums } from './artists.js';
import { albumsWithoutTracks, createAlbum, fetchEdition, storeAlbumDetails } from './store.js';
import { tagImport } from './tagging.js';

/** How often monitored artists are checked for new albums. */
export const refreshEveryMs = 12 * 60 * 60 * 1000;
/** The job that fetches the tracks of albums that have none, one album at a time. */
export const tracksJob = 'music.tracks';

type MusicProvider = MetadataProvider & MetadataMusicDescriber;

/** MusicBrainz as registered when it is asked, since its feature loads after this one. */
const musicBrainzFrom = (registry: Registry): MusicProvider => {
  const provider = (): MusicProvider => {
    const found = registry.metadata.get('musicbrainz');
    if (found && canDescribeMusic(found)) return found;
    throw new PluginError('unreachable', 'MusicBrainz is not set up, so music cannot be looked up');
  };
  return {
    id: 'musicbrainz',
    search: async (query, options) => provider().search(query, options),
    get: async (ref, options) => provider().get(ref, options),
    getChildren: async (ref, options) => provider().getChildren(ref, options),
    discover: async (request, options) => provider().discover(request, options),
    searchArtists: async (text, options) => provider().searchArtists(text, options),
    artist: async (id, options) => provider().artist(id, options),
    searchAlbums: async (text, year, options) => provider().searchAlbums(text, year, options),
    searchTracks: async (text, options) => provider().searchTracks(text, options),
    album: async (id, options) => provider().album(id, options),
    artistAlbums: async (id, filter, options) => provider().artistAlbums(id, filter, options),
    releases: async (id, options) => provider().releases(id, options),
    release: async (id, options) => provider().release(id, options),
  };
};

const asProblem = (what: string) => (error: unknown) => {
  if (!(error instanceof PluginError)) throw error;
  if (error.kind === 'not_found') fail(404, `No such ${what}`);
  return fail(error.kind === 'unreachable' ? 502 : 503, error.message);
};

/**
 * Music from MusicBrainz: albums, each a title whose tracks are its episodes, and the artists that
 * add them. Registers the music module, the music routes, a job that adds monitored artists' new
 * albums and fetches the tracks of albums without them, and writes tags into imported tracks.
 */
export const musicLibrary: LibraryKindFactory = (context: FeatureContext, { search }) => {
  const { registry, database, config, jobs, events, route, app, log } = context;
  const music = musicBrainzFrom(registry);
  const module = createMusicModule({
    metadata: music,
    albums: {
      get: (titleId) => {
        const artist = database.musicAlbums.get(titleId)?.artistCredit;
        return {
          ...(artist !== undefined && { artist }),
          tracks: database.musicTracks.listByTitle(titleId),
        };
      },
    },
  });
  registry.mediaTypes.register(module);

  const status = (album: Title) => {
    const episodes = database.episodes.listByTitle(album.id);
    const held = new Set(database.files.listByTitle(album.id).flatMap((file) => file.episodeIds));
    return albumStatus(album, episodes.length, episodes.filter(({ id }) => held.has(id)).length);
  };

  const detail = (album: Title) => ({
    ...libraryTitle({ database, config }, album, status(album)),
    seasons: database.seasons.listByTitle(album.id),
    episodes: database.episodes.listByTitle(album.id),
    files: database.files.listByTitle(album.id),
  });

  const checkRootFolder = (folder: string) => {
    if (!isAbsolute(folder)) invalid('body.rootFolder', 'must be an absolute path');
    if (config.mediaRoots.length > 0 && !config.mediaRoots.some((root) => inside(root, folder))) {
      invalid('body.rootFolder', 'must be inside one of the media roots');
    }
  };
  const checkProfile = (id: QualityProfileId | undefined) => {
    if (id !== undefined && !database.qualityProfiles.get(id)) {
      invalid('body.qualityProfileId', 'no such quality profile');
    }
  };

  const searchFor = (album: Title) => {
    if (!album.monitored) return;
    try {
      search({ titleId: album.id });
    } catch (error) {
      if (!(error instanceof OrchestratorError)) throw error;
      log.warn({ err: error, titleId: album.id }, 'could not search for the album');
    }
  };

  // Albums added with an artist and searchNow, searched for once their tracks are in.
  const searchWhenFilled = new Set<string>();

  const fillTracks = async (signal?: AbortSignal) => {
    for (const album of albumsWithoutTracks(database)) {
      signal?.throwIfAborted();
      const id = album.externalIds.musicbrainz;
      if (id === undefined) continue;
      try {
        const found = await music.album(id, signal ? { signal } : undefined);
        if (!found) continue;
        const edition = await fetchEdition(music, id, signal ? { signal } : undefined);
        const current = database.titles.get(album.id);
        if (!current) continue;
        storeAlbumDetails(database, current, found, edition);
        if (searchWhenFilled.delete(album.id)) searchFor(current);
      } catch (error) {
        if (signal?.aborted === true) throw error;
        log.warn({ err: error, titleId: album.id }, "an album's tracks could not be fetched");
      }
    }
  };
  const fillSoon = () =>
    jobs.once({ name: tracksJob, run: async ({ signal }) => fillTracks(signal) });

  jobs.every(refreshEveryMs, {
    name: 'music.refresh',
    run: async ({ signal, log: jobLog }) => {
      if (!registry.metadata.get('musicbrainz')) {
        jobLog.debug('MusicBrainz is not set up, so artists are not refreshed');
        return;
      }
      for (const artist of database.musicArtists.list({ monitored: true })) {
        signal.throwIfAborted();
        try {
          await addArtistAlbums(database, music, artist, 'all', { signal });
        } catch (error) {
          if (signal.aborted) throw error;
          jobLog.warn({ err: error, artistId: artist.id }, 'an artist could not be refreshed');
        }
      }
      await fillTracks(signal);
    },
  });

  // Tags are written after the import, through a new file, so the seeding download is untouched.
  let tagging = Promise.resolve();
  const stop = events.subscribe(({ event }) => {
    if (event.type !== 'import_done' || event.result.status !== 'imported') return;
    const { result } = event;
    tagging = tagging
      .then(async () => {
        await tagImport(database, result, log);
      })
      .catch((error: unknown) => {
        log.warn({ err: error, titleId: result.titleId }, 'the album could not be tagged');
      });
  });
  app.addHook('onClose', async () => {
    stop();
    await tagging;
  });

  // The artist routes.
  const artistOf = (artistId: MusicArtist['id']) =>
    database.musicArtists.get(artistId) ?? fail(404, 'No such artist');
  const albumsOf = (artist: MusicArtist) =>
    database.musicAlbums
      .listByArtist(artist.id)
      .flatMap(({ titleId }) => {
        const album = database.titles.get(titleId);
        return album ? [album] : [];
      })
      .toSorted((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.title.localeCompare(b.title));
  const artistDetail = (artist: MusicArtist): MusicArtistDetail => ({
    ...artist,
    albums: albumsOf(artist).map((album) =>
      libraryTitle({ database, config }, album, status(album)),
    ),
  });

  const shownDetail = (request: FastifyRequest, artist: MusicArtist): MusicArtistDetail => {
    const { albums, ...rest } = artistDetail(artist);
    return {
      ...shownTo(request, rest),
      albums: albums.map((album) => shownTo(request, album)),
    };
  };

  route(musicRoutes.listArtists).handle((_input, request) => ({
    items: database.musicArtists.list().map((stored) => {
      const artist = shownTo(request, stored);
      const albums = albumsOf(artist);
      return {
        ...artist,
        albumCount: albums.length,
        downloadedCount: albums.filter((album) => status(album) === 'downloaded').length,
      };
    }),
  }));

  route(musicRoutes.lookupArtists).handle(async ({ query }) => {
    const found = await music.searchArtists(query.text).catch(asProblem('artist'));
    return {
      items: found.map((artist) => {
        const known = database.musicArtists.findByMusicBrainzId(artist.id);
        return { ...artist, ...(known && { artistId: known.id }) };
      }),
    };
  });

  route(musicRoutes.lookupTracks).handle(async ({ query }) => {
    const found = await music.searchTracks(query.text).catch(asProblem('track'));
    return {
      items: found.map((track) => ({
        ...track,
        albums: track.albums.map((album) => {
          const id = album.title.externalIds.musicbrainz;
          const known =
            id === undefined
              ? undefined
              : database.titles.listByExternalId('music', 'musicbrainz', id)[0];
          return { ...album, ...(known && { titleId: known.id }) };
        }),
      })),
    };
  });

  route(musicRoutes.addArtist).handle(async ({ body }, request) => {
    refuseFolders(request, body);
    checkProfile(body.qualityProfileId);
    if (body.rootFolder !== undefined) checkRootFolder(body.rootFolder);
    const alreadyAdded = () => {
      const known = database.musicArtists.findByMusicBrainzId(body.musicbrainzId);
      if (known) {
        fail(409, `${known.name} is already in the library`, problemTypes.alreadyInLibrary);
      }
    };
    alreadyAdded();
    const found =
      (await music.artist(body.musicbrainzId).catch(asProblem('artist'))) ??
      fail(404, 'No such artist');
    const settings = readSettings(database);
    const fallback = settings.defaultQualityProfiles.music;
    const qualityProfileId =
      body.qualityProfileId ??
      (fallback && database.qualityProfiles.get(fallback) ? fallback : undefined);
    const artist = database.transaction(() => {
      alreadyAdded();
      return database.musicArtists.create({
        musicbrainzId: found.id,
        name: found.name,
        ...(found.sortName !== undefined && { sortName: found.sortName }),
        ...(found.disambiguation !== undefined && { disambiguation: found.disambiguation }),
        ...(found.type !== undefined && { type: found.type }),
        ...(found.country !== undefined && { country: found.country }),
        ...(found.beginYear !== undefined && { beginYear: found.beginYear }),
        ...(found.endYear !== undefined && { endYear: found.endYear }),
        monitored: body.monitored ?? true,
        albumTypes: body.albumTypes ?? ['album', 'ep'],
        includeSecondary: body.includeSecondary ?? false,
        ...(qualityProfileId !== undefined && { qualityProfileId }),
        ...(body.rootFolder !== undefined && { rootFolder: body.rootFolder }),
      });
    });
    try {
      const added = await addArtistAlbums(database, music, artist, body.monitorAlbums ?? 'all');
      if (body.searchNow === true) for (const album of added) searchWhenFilled.add(album.id);
    } catch (error) {
      // The artist stays; the refresh adds their albums later.
      log.warn({ err: error, artistId: artist.id }, "the artist's albums could not be added");
    }
    fillSoon();
    return shownDetail(request, artist);
  });

  route(musicRoutes.getArtist).handle(({ params }, request) =>
    shownDetail(request, artistOf(params.artistId)),
  );

  route(musicRoutes.updateArtist).handle(({ params, body }, request) => {
    const artist = artistOf(params.artistId);
    if (body.qualityProfileId !== undefined && body.qualityProfileId !== null) {
      checkProfile(body.qualityProfileId);
    }
    const saved =
      database.musicArtists.update(artist.id, {
        ...(body.monitored !== undefined && { monitored: body.monitored }),
        ...(body.albumTypes !== undefined && { albumTypes: body.albumTypes }),
        ...(body.includeSecondary !== undefined && { includeSecondary: body.includeSecondary }),
        ...(body.qualityProfileId !== undefined && { qualityProfileId: body.qualityProfileId }),
      }) ?? fail(404, 'No such artist');
    return shownDetail(request, saved);
  });

  route(musicRoutes.removeArtist).handle(({ params }) => {
    const artist = artistOf(params.artistId);
    database.transaction(() => {
      for (const album of albumsOf(artist)) database.titles.delete(album.id);
      database.musicArtists.delete(artist.id);
    });
  });

  route(musicRoutes.refreshArtist).handle(async ({ params }, request) => {
    const artist = artistOf(params.artistId);
    await addArtistAlbums(database, music, artist, 'all').catch(asProblem('artist'));
    fillSoon();
    return shownDetail(request, artist);
  });

  route(musicRoutes.getAlbum).handle(({ params }) => {
    const album = database.titles.get(params.titleId);
    if (album?.mediaType !== 'music') fail(404, 'No such album');
    const details = database.musicAlbums.get(params.titleId) ?? fail(404, 'No such album');
    return { album: details, tracks: database.musicTracks.listByTitle(params.titleId) };
  });

  return {
    status,
    detail,
    add: async (body) => {
      const { externalIds, qualityProfileId, rootFolder } = body;
      const id = externalIds.musicbrainz;
      if (id === undefined) {
        return invalid('body.externalIds', 'an album needs a MusicBrainz release group id');
      }
      checkProfile(qualityProfileId);
      if (rootFolder !== undefined) checkRootFolder(rootFolder);
      const alreadyAdded = () => {
        const [first] = database.titles.listByExternalId('music', 'musicbrainz', id);
        if (first) {
          fail(409, `${first.title} is already in the library`, problemTypes.alreadyInLibrary);
        }
      };
      alreadyAdded();

      const { found, edition } = await (async () => {
        const album = (await music.album(id)) ?? fail(404, 'No such album');
        return { found: album, edition: await fetchEdition(music, id) };
      })().catch(asProblem('album'));
      // Filed under the artist when they are in the library.
      const artist = found.artistIds
        .map((artistId) => database.musicArtists.findByMusicBrainzId(artistId))
        .find((known) => known !== undefined);
      const album = database.transaction(() => {
        alreadyAdded();
        return createAlbum(
          database,
          found,
          edition,
          {
            ...(body.monitored !== undefined && { monitored: body.monitored }),
            ...(qualityProfileId !== undefined && { qualityProfileId }),
            ...(rootFolder !== undefined && { rootFolder }),
            ...(body.languagePreference !== undefined && {
              languagePreference: body.languagePreference,
            }),
          },
          artist?.id,
        );
      });
      if (edition === undefined) fillSoon();
      return detail(album);
    },
  };
};
