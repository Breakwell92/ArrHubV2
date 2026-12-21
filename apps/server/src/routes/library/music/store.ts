import type {
  CallOptions,
  MetadataAlbum,
  MetadataAlbumEditionDetails,
  MetadataMusicDescriber,
  MusicArtistId,
  Title,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { albumAirDate, mainEdition, newAlbum, planTracks } from '@arrhub/media-music';
import type { AlbumChoices } from '@arrhub/media-music';
import { localDate } from '../series/today.js';

/** The edition whose tracks stand for the album, with its tracks. None for an album without any. */
export async function fetchEdition(
  music: MetadataMusicDescriber,
  albumId: string,
  options?: CallOptions,
): Promise<MetadataAlbumEditionDetails | undefined> {
  const chosen = mainEdition(await music.releases(albumId, options));
  return chosen && (await music.release(chosen.id, options));
}

/**
 * Stores what an album has beyond its title: its artist and types, and the edition's tracks as
 * episodes of season 1, numbered across the discs. Tracks that are no longer on it go, unless a
 * file holds them. A track "airs" with the album, else today, so a released album is wanted at
 * once.
 */
export function storeAlbumDetails(
  database: Database,
  album: Title,
  found: MetadataAlbum,
  edition: MetadataAlbumEditionDetails | undefined,
  artistId?: MusicArtistId,
): void {
  database.transaction(() => {
    const current = database.musicAlbums.get(album.id);
    const linked = artistId ?? current?.artistId;
    const artistCredit = found.artist ?? current?.artistCredit;
    database.musicAlbums.set({
      titleId: album.id,
      ...(linked !== undefined && { artistId: linked }),
      ...(artistCredit !== undefined && { artistCredit }),
      artistMusicbrainzIds: found.artistIds,
      ...(found.primaryType !== undefined && { primaryType: found.primaryType }),
      secondaryTypes: found.secondaryTypes,
      ...(edition !== undefined && { editionId: edition.id }),
    });
    if (edition === undefined) return;

    const tracks = planTracks(edition);
    const airDate = albumAirDate(album) ?? localDate();
    database.seasons.upsert(album.id, [
      { seasonNumber: 1, monitored: album.monitored, episodeCount: tracks.length },
    ]);
    const episodes = database.episodes.upsert(
      album.id,
      tracks.map((track) => ({
        seasonNumber: 1,
        episodeNumber: track.position,
        title: track.title,
        airDate,
        monitored: album.monitored,
        ...(track.lengthSeconds !== undefined && {
          runtimeMinutes: Math.round(track.lengthSeconds / 60),
        }),
      })),
    );
    database.musicTracks.set(
      tracks.flatMap((track, index) => {
        const episode = episodes[index];
        return episode === undefined
          ? []
          : [
              {
                episodeId: episode.id,
                titleId: album.id,
                discNumber: track.discNumber,
                trackNumber: track.trackNumber,
                ...(track.number !== undefined && { number: track.number }),
                ...(track.lengthSeconds !== undefined && { lengthSeconds: track.lengthSeconds }),
                ...(track.recordingId !== undefined && { recordingId: track.recordingId }),
                ...(track.artist !== undefined && { artistCredit: track.artist }),
              },
            ];
      }),
    );

    const held = new Set(database.files.listByTitle(album.id).flatMap((file) => file.episodeIds));
    for (const episode of database.episodes.listByTitle(album.id)) {
      if (episode.episodeNumber > tracks.length && !held.has(episode.id)) {
        database.episodes.delete(episode.id);
      }
    }
  });
}

/**
 * Adds an album to the library with what MusicBrainz says. Its tracks come with it when the
 * edition is known, or later from the refresh.
 */
export function createAlbum(
  database: Database,
  found: MetadataAlbum,
  edition: MetadataAlbumEditionDetails | undefined,
  choices: AlbumChoices,
  artistId?: MusicArtistId,
): Title {
  return database.transaction(() => {
    const album = database.titles.create(newAlbum(found, choices));
    storeAlbumDetails(database, album, found, edition, artistId);
    return album;
  });
}

/** Albums of the library with no tracks yet: just added with an artist, or with none at MusicBrainz. */
export const albumsWithoutTracks = (database: Database): Title[] =>
  database.titles
    .list({ mediaType: 'music' })
    .filter((album) => database.musicTracks.listByTitle(album.id).length === 0);
