/** What is written into a track's file, from MusicBrainz. */
export interface TrackTags {
  title: string;
  /** The track's artist credit, which is the album's unless a guest is on it. */
  artist: string;
  albumArtist: string;
  album: string;
  trackNumber: number;
  trackCount?: number;
  discNumber: number;
  discCount?: number;
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  date?: string;
  musicbrainz?: {
    /** The edition's id, which MusicBrainz's own tagger calls the album id. */
    releaseId?: string;
    releaseGroupId?: string;
    recordingId?: string;
    artistIds?: readonly string[];
    albumArtistIds?: readonly string[];
  };
}

/** `n` or `n/total`, as ID3 and many players write a track or disc. */
export const ofTotal = (number: number, total: number | undefined): string =>
  total === undefined ? String(number) : `${String(number)}/${String(total)}`;
