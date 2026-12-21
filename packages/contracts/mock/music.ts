import { mergePatch, MusicArtistIdSchema, MusicArtistSchema } from '@arrhub/contracts';
import type {
  MetadataArtist,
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
];

/** Artists kept in memory. Adding one adds no albums, as the mock has no MusicBrainz. */
export const createMockMusic = () => {
  const artists: MusicArtist[] = [];
  const find = (id: string) => artists.find((artist) => artist.id === id) ?? fail(404, 'Not found');
  const detail = (artist: MusicArtist): MusicArtistDetail => ({ ...artist, albums: [] });

  return {
    listArtists: () => ({
      items: artists
        .toSorted((a, b) => (a.sortName ?? a.name).localeCompare(b.sortName ?? b.name))
        .map((artist) => ({ ...artist, albumCount: 0, downloadedCount: 0 })),
    }),
    lookupArtists: ({ query }: Input<'lookupArtists'>) => ({
      items: known
        .filter(({ name }) => name.toLowerCase().includes(query.text.toLowerCase()))
        .map((artist) => {
          const added = artists.find(({ musicbrainzId }) => musicbrainzId === artist.id);
          return added ? { ...artist, artistId: added.id } : artist;
        }),
    }),
    addArtist: ({ body }: Input<'addArtist'>) => {
      const found =
        known.find(({ id }) => id === body.musicbrainzId) ?? fail(404, 'No such artist');
      if (artists.some(({ musicbrainzId }) => musicbrainzId === found.id)) {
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
      artists.push(artist);
      return detail(artist);
    },
    getArtist: ({ params }: Input<'getArtist'>) => detail(find(params.artistId)),
    updateArtist: ({ params, body }: Input<'updateArtist'>) => {
      const artist = find(params.artistId);
      const updated = MusicArtistSchema.parse({
        ...(mergePatch(artist, body) as object),
        updatedAt: new Date().toISOString(),
      });
      artists[artists.indexOf(artist)] = updated;
      return detail(updated);
    },
    removeArtist: ({ params }: Input<'removeArtist'>) => {
      artists.splice(artists.indexOf(find(params.artistId)), 1);
      return undefined;
    },
    refreshArtist: ({ params }: Input<'refreshArtist'>) => detail(find(params.artistId)),
    // Any title is an album with no credit or tracks, as the mock's albums aren't mocked.
    getAlbum: ({ params }: Input<'getAlbum'>) => ({
      album: { titleId: params.titleId, artistMusicbrainzIds: [], secondaryTypes: [] },
      tracks: [],
    }),
  };
};
