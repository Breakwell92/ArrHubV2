import {
  LibraryTitleSchema,
  mergePatch,
  MusicArtistIdSchema,
  MusicArtistSchema,
} from '@arrhub/contracts';
import type {
  LibraryTitle,
  LibraryTitleDetail,
  MetadataArtist,
  MusicAlbum,
  MusicAlbumDetail,
  MusicArtist,
  MusicArtistDetail,
  RouteInput,
  Routes,
} from '@arrhub/contracts';
import { fail } from './problem.js';

type Input<Name extends keyof Routes['music']> = RouteInput<Routes['music'][Name]>;

// MusicBrainz's artists the lookup knows. Their albums are not mocked.
const known: MetadataArtist[] = [
  {
    id: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
    name: 'Radiohead',
    sortName: 'Radiohead',
    type: 'Group',
    country: 'GB',
    beginYear: 1991,
  },
  {
    id: '9c9f1380-2516-4fc9-a3e6-f9f61941d090',
    name: 'Muse',
    sortName: 'Muse',
    type: 'Group',
    country: 'GB',
    beginYear: 1994,
  },
  {
    // Made up.
    id: '7c1d2e3f-0000-4000-8000-000000000003',
    name: 'Velvet Orchard',
    sortName: 'Velvet Orchard',
    disambiguation: 'dream pop duo',
    type: 'Group',
    country: 'NZ',
    beginYear: 2017,
  },
];

/** What the music routes read and change of the mock's state. */
interface MusicState {
  titles: LibraryTitleDetail[];
  artists: MusicArtist[];
  albums: MusicAlbum[];
}

/**
 * Artists and what albums keep beyond their titles, kept in memory beside the library. Adding an
 * artist adds no albums, as the mock has no MusicBrainz.
 */
export const createMockMusic = (
  state: MusicState,
  detail: (titleId: string) => LibraryTitleDetail,
) => {
  const find = (id: string) =>
    state.artists.find((artist) => artist.id === id) ?? fail(404, 'Not found');
  const albumsOf = (artist: MusicArtist): LibraryTitle[] =>
    state.albums
      .filter(({ artistId }) => artistId === artist.id)
      .flatMap(({ titleId }) => {
        if (!state.titles.some(({ id }) => id === titleId)) return [];
        // Only what the list has, without the seasons, episodes and files.
        const fields = Object.entries(detail(titleId)).filter(
          ([key]) => key in LibraryTitleSchema.shape,
        );
        return [LibraryTitleSchema.parse(Object.fromEntries(fields))];
      })
      .toSorted((a, b) => (a.year ?? 0) - (b.year ?? 0));
  const artistDetail = (artist: MusicArtist): MusicArtistDetail => ({
    ...artist,
    albums: albumsOf(artist),
  });

  return {
    listArtists: () => ({
      items: state.artists
        .toSorted((a, b) => (a.sortName ?? a.name).localeCompare(b.sortName ?? b.name))
        .map((artist) => {
          const albums = albumsOf(artist);
          return {
            ...artist,
            albumCount: albums.length,
            downloadedCount: albums.filter(({ status }) => status === 'downloaded').length,
          };
        }),
    }),
    lookupArtists: ({ query }: Input<'lookupArtists'>) => ({
      items: known
        .filter(({ name }) => name.toLowerCase().includes(query.text.toLowerCase()))
        .map((artist) => {
          const added = state.artists.find(({ musicbrainzId }) => musicbrainzId === artist.id);
          return added ? { ...artist, artistId: added.id } : artist;
        }),
    }),
    addArtist: ({ body }: Input<'addArtist'>) => {
      const found =
        known.find(({ id }) => id === body.musicbrainzId) ?? fail(404, 'No such artist');
      if (state.artists.some(({ musicbrainzId }) => musicbrainzId === found.id)) {
        fail(409, `${found.name} is already in the library`);
      }
      const now = new Date().toISOString();
      const { id: musicbrainzId, ...rest } = found;
      const artist: MusicArtist = {
        ...rest,
        id: MusicArtistIdSchema.parse(crypto.randomUUID()),
        musicbrainzId,
        monitored: body.monitored ?? true,
        albumTypes: body.albumTypes ?? ['album', 'ep'],
        includeSecondary: body.includeSecondary ?? false,
        ...(body.qualityProfileId !== undefined && { qualityProfileId: body.qualityProfileId }),
        ...(body.rootFolder !== undefined && { rootFolder: body.rootFolder }),
        createdAt: now,
        updatedAt: now,
      };
      state.artists.push(artist);
      return artistDetail(artist);
    },
    getArtist: ({ params }: Input<'getArtist'>) => artistDetail(find(params.artistId)),
    updateArtist: ({ params, body }: Input<'updateArtist'>) => {
      const artist = find(params.artistId);
      const updated = MusicArtistSchema.parse({
        ...(mergePatch(artist, body) as object),
        updatedAt: new Date().toISOString(),
      });
      state.artists[state.artists.indexOf(artist)] = updated;
      return artistDetail(updated);
    },
    // Like the server: the artist's albums leave the library too. Their files stay.
    removeArtist: ({ params }: Input<'removeArtist'>) => {
      const artist = find(params.artistId);
      const theirs = new Set(
        state.albums.filter(({ artistId }) => artistId === artist.id).map(({ titleId }) => titleId),
      );
      state.artists.splice(state.artists.indexOf(artist), 1);
      state.albums = state.albums.filter(({ titleId }) => !theirs.has(titleId));
      state.titles = state.titles.filter(({ id }) => !theirs.has(id));
      return undefined;
    },
    refreshArtist: ({ params }: Input<'refreshArtist'>) => artistDetail(find(params.artistId)),
    // An album added on its own has no credit, as the mock has no MusicBrainz. Its tracks are its
    // episodes, all on one disc, with made-up lengths.
    getAlbum: ({ params }: Input<'getAlbum'>): MusicAlbumDetail => {
      const title = detail(params.titleId);
      const album = state.albums.find(({ titleId }) => titleId === title.id) ?? {
        titleId: title.id,
        artistMusicbrainzIds: [],
        secondaryTypes: [],
      };
      return {
        album,
        tracks: title.episodes.map((episode) => ({
          episodeId: episode.id,
          titleId: title.id,
          discNumber: 1,
          trackNumber: episode.episodeNumber,
          lengthSeconds: 150 + ((episode.episodeNumber * 47) % 140),
        })),
      };
    },
  };
};
