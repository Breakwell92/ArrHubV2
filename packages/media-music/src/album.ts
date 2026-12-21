import type { Episode, EpisodeId, MusicTrack, TitleId } from '@arrhub/contracts';

/**
 * What the module needs to know of a library album beyond its title and episodes: who it is by,
 * and each track's disc and place on it. The server reads them from the database.
 */
export interface AlbumFacts {
  /** The artist credit as printed, such as "Lemaitre & RebMoe". */
  artist?: string;
  tracks: readonly MusicTrack[];
}

/** Read at each call, as albums are added and refreshed. Synchronous, like a database read. */
export interface MusicAlbumSource {
  get(titleId: TitleId): AlbumFacts | undefined;
}

/** A track's disc and place on it, from the facts, else from its place on the album. */
export interface TrackPlace {
  discNumber: number;
  trackNumber: number;
}

export const placeOf = (episode: Episode, facts: AlbumFacts | undefined): TrackPlace => {
  const track = facts?.tracks.find(({ episodeId }) => episodeId === episode.id);
  return track
    ? { discNumber: track.discNumber, trackNumber: track.trackNumber }
    : { discNumber: 1, trackNumber: episode.episodeNumber };
};

/** How many discs the album has, by the facts. One when they don't say. */
export const discCount = (facts: AlbumFacts | undefined): number =>
  Math.max(1, ...(facts?.tracks.map(({ discNumber }) => discNumber) ?? []));

export const trackOf = (
  facts: AlbumFacts | undefined,
  episodeId: EpisodeId,
): MusicTrack | undefined => facts?.tracks.find((track) => track.episodeId === episodeId);
