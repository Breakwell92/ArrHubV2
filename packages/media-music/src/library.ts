import type {
  MetadataAlbum,
  MetadataAlbumEdition,
  MetadataAlbumEditionDetails,
  Title,
  TitleStatus,
} from '@arrhub/contracts';
import type { TrackTags } from './tags/tags.js';

export type NewAlbum = Omit<Title, 'id' | 'createdAt' | 'updatedAt'>;

/** What the person chose when adding an album. */
export type AlbumChoices = Partial<
  Pick<Title, 'monitored' | 'qualityProfileId' | 'rootFolder' | 'languagePreference'>
>;

/**
 * A new library album from what MusicBrainz says and what the person chose. Its language
 * preference is "any", as music has no dubs: the language engine then lets every release through.
 */
export function newAlbum(found: MetadataAlbum, choices: AlbumChoices = {}): NewAlbum {
  const { title } = found;
  const sortTitle = title.title.replace(/^(?:the|an?) +(?=\S)/i, '');
  return {
    mediaType: 'music',
    title: title.title,
    ...(sortTitle !== title.title && { sortTitle }),
    ...(title.year !== undefined && { year: title.year }),
    ...(title.releaseDate !== undefined && { releaseDate: title.releaseDate }),
    alternativeTitles: title.alternativeTitles,
    ...(title.overview !== undefined && { overview: title.overview }),
    ...(title.posterUrl !== undefined && { posterUrl: title.posterUrl }),
    externalIds: title.externalIds,
    monitored: choices.monitored ?? true,
    waitForMatch: false,
    ...(choices.qualityProfileId !== undefined && { qualityProfileId: choices.qualityProfileId }),
    ...(choices.rootFolder !== undefined && { rootFolder: choices.rootFolder }),
    languagePreference: choices.languagePreference ?? 'any',
  };
}

const dateOrder = (date: string | undefined) => date ?? '9999';

/**
 * The edition whose tracks stand for the album: an official one with the track count most
 * editions have, so bonus tracks and deluxe discs are left out, then the fewest discs, then the
 * earliest. The same choice as the MusicBrainz provider's `getChildren`.
 */
export function mainEdition(
  editions: readonly MetadataAlbumEdition[],
): MetadataAlbumEdition | undefined {
  const official = editions.filter(({ status }) => status === 'Official');
  const pool = (official.length > 0 ? official : editions).filter(
    ({ trackCount }) => trackCount > 0,
  );
  const counts = new Map<number, number>();
  for (const { trackCount } of pool) counts.set(trackCount, (counts.get(trackCount) ?? 0) + 1);
  const usual = [...counts].sort(([a, many], [b, more]) => more - many || a - b)[0]?.[0];
  return pool
    .filter(({ trackCount }) => trackCount === usual)
    .sort(
      (left, right) =>
        left.discCount - right.discCount ||
        dateOrder(left.date).localeCompare(dateOrder(right.date)) ||
        left.id.localeCompare(right.id),
    )[0];
}

/** One track of the album as the library stores it: an episode of season 1, and its place. */
export interface PlannedTrack {
  /** Its place across the whole album, from 1: the episode number. */
  position: number;
  discNumber: number;
  trackNumber: number;
  number?: string;
  title: string;
  lengthSeconds?: number;
  recordingId?: string;
  artist?: string;
}

/** The edition's tracks in order, numbered across its discs. */
export const planTracks = (edition: MetadataAlbumEditionDetails): PlannedTrack[] =>
  edition.tracks
    .toSorted((a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber)
    .map((track, index) => ({
      position: index + 1,
      discNumber: track.discNumber,
      trackNumber: track.trackNumber,
      title: track.title,
      ...(track.number !== undefined && { number: track.number }),
      ...(track.lengthSeconds !== undefined && { lengthSeconds: track.lengthSeconds }),
      ...(track.recordingId !== undefined && { recordingId: track.recordingId }),
      ...(track.artist !== undefined && { artist: track.artist }),
    }));

/**
 * The date the album's tracks "aired": its release date, else the first of January of its year.
 * A track is searched for once that has passed, so an album that is out is wanted at once.
 */
export const albumAirDate = (album: Pick<Title, 'releaseDate' | 'year'>): string | undefined =>
  album.releaseDate ?? (album.year === undefined ? undefined : `${String(album.year)}-01-01`);

/** Downloaded when every track has a file, wanted while monitored, else missing. */
export const albumStatus = (
  album: Pick<Title, 'monitored'>,
  trackCount: number,
  tracksWithFiles: number,
): TitleStatus => {
  if (trackCount > 0 ? tracksWithFiles >= trackCount : tracksWithFiles > 0) return 'downloaded';
  return album.monitored ? 'wanted' : 'missing';
};

export interface TagSource {
  album: Pick<Title, 'title' | 'releaseDate' | 'year' | 'externalIds'>;
  albumArtist: string;
  albumArtistIds?: readonly string[];
  editionId?: string;
  /** Tracks on this track's disc, as players count them. */
  trackCount: number;
  discCount: number;
  track: {
    title?: string;
    discNumber: number;
    trackNumber: number;
    artist?: string;
    recordingId?: string;
  };
}

/** The tags of one track, from what the library knows of its album. */
export const tagsOf = ({
  album,
  albumArtist,
  albumArtistIds,
  editionId,
  trackCount,
  discCount,
  track,
}: TagSource): TrackTags => {
  const date = album.releaseDate ?? (album.year === undefined ? undefined : String(album.year));
  const releaseGroupId = album.externalIds.musicbrainz;
  const musicbrainz = {
    ...(editionId !== undefined && { releaseId: editionId }),
    ...(releaseGroupId !== undefined && { releaseGroupId }),
    ...(track.recordingId !== undefined && { recordingId: track.recordingId }),
    // A guest's id isn't known per track, so the album's ids stand for the track's only when
    // the track has the album's credit.
    ...(albumArtistIds !== undefined &&
      albumArtistIds.length > 0 && {
        albumArtistIds,
        ...(track.artist === undefined && { artistIds: albumArtistIds }),
      }),
  };
  return {
    title: track.title ?? `Track ${String(track.trackNumber)}`,
    artist: track.artist ?? albumArtist,
    albumArtist,
    album: album.title,
    trackNumber: track.trackNumber,
    ...(trackCount > 0 && { trackCount }),
    discNumber: track.discNumber,
    discCount,
    ...(date !== undefined && { date }),
    musicbrainz,
  };
};
