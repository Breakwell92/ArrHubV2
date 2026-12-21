import type {
  AlbumType,
  CallOptions,
  MetadataAlbum,
  MetadataMusicDescriber,
  MusicArtist,
  Title,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { albumAirDate } from '@arrhub/media-music';
import { localDate } from '../series/today.js';
import { createAlbum } from './store.js';

/** The types MusicBrainz gives albums, as an artist's `albumTypes` name them. */
const typeOf = (album: MetadataAlbum): AlbumType | undefined => {
  const type = album.primaryType?.toLowerCase();
  return type === 'album' || type === 'ep' || type === 'single' || type === 'broadcast'
    ? type
    : type === undefined
      ? undefined
      : 'other';
};

/** Whether the artist wants albums like this one: its type, and its secondary types. */
export const wanted = (artist: MusicArtist, album: MetadataAlbum): boolean => {
  const type = typeOf(album);
  if (type !== undefined && !artist.albumTypes.includes(type)) return false;
  return artist.includeSecondary || album.secondaryTypes.length === 0;
};

/** Whether the album is out by today. One without a date counts as out. */
const isOut = (album: MetadataAlbum, today: string) => {
  const date = albumAirDate(album.title);
  return date === undefined || date <= today;
};

/**
 * Adds the artist's albums that the library doesn't have, without their tracks, which the refresh
 * fetches one album at a time. An album already in the library is filed under the artist. New
 * albums are monitored with the artist, except those already out when `future` is asked for.
 */
export async function addArtistAlbums(
  database: Database,
  music: MetadataMusicDescriber,
  artist: MusicArtist,
  monitorAlbums: 'all' | 'future',
  options?: CallOptions,
): Promise<Title[]> {
  const found = await music.artistAlbums(
    artist.musicbrainzId,
    { types: artist.albumTypes, includeSecondary: artist.includeSecondary },
    options,
  );
  const today = localDate();
  const added: Title[] = [];
  database.transaction(() => {
    for (const album of found.filter((one) => wanted(artist, one))) {
      const id = album.title.externalIds.musicbrainz;
      if (id === undefined) continue;
      const [known] = database.titles.listByExternalId('music', 'musicbrainz', id);
      if (known) {
        const details = database.musicAlbums.get(known.id);
        if (details && details.artistId === undefined) {
          database.musicAlbums.set({ ...details, artistId: artist.id });
        }
        continue;
      }
      const monitored = artist.monitored && (monitorAlbums === 'all' || !isOut(album, today));
      added.push(
        createAlbum(
          database,
          album,
          undefined,
          {
            monitored,
            ...(artist.qualityProfileId !== undefined && {
              qualityProfileId: artist.qualityProfileId,
            }),
            ...(artist.rootFolder !== undefined && { rootFolder: artist.rootFolder }),
          },
          artist.id,
        ),
      );
    }
  });
  return added;
}
