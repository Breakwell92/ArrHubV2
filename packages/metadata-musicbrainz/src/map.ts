import type { MetadataTitle, MetadataTrack } from '@arrhub/contracts';
import type {
  CoverArt,
  MusicBrainzArtistAnswer,
  MusicBrainzArtistCredit,
  MusicBrainzReleaseAnswer,
  MusicBrainzReleaseGroup,
  MusicBrainzReleaseSummary,
} from './schemas.js';

/** An artist: a person, group, orchestra or other. */
export interface MusicBrainzArtist {
  id: string;
  name: string;
  sortName?: string;
  /** What tells two artists of the same name apart, such as "pre‐Radiohead group". */
  disambiguation?: string;
  /** Person, Group, Orchestra, Choir, Character or Other. */
  type?: string;
  /** ISO 3166-1 code, such as GB. */
  country?: string;
  /** The year they were born or formed, and died or split up. */
  beginYear?: number;
  endYear?: number;
}

/** An album, single or EP: a MusicBrainz release group, which collects its editions. */
export interface MusicBrainzAlbum {
  title: MetadataTitle;
  /** The credit as printed, such as "Lemaitre & RebMoe". */
  artist?: string;
  artistIds: string[];
  /** Album, Single, EP, Broadcast or Other. */
  primaryType?: string;
  /** Such as Compilation, Live, Remix or Soundtrack. Empty for a studio album. */
  secondaryTypes: string[];
  disambiguation?: string;
}

/** One edition of an album, such as the 1997 Japanese CD or the 2008 vinyl. */
export interface MusicBrainzRelease {
  id: string;
  title: string;
  /** Official, Promotion, Bootleg or Pseudo-Release. */
  status?: string;
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  date?: string;
  country?: string;
  disambiguation?: string;
  /** Each disc's format, such as CD, 12" Vinyl or Digital Media. */
  formats: string[];
  discCount: number;
  trackCount: number;
}

export interface MusicBrainzTrack extends MetadataTrack {
  /** The number as printed, such as A1 on vinyl. */
  number?: string;
  lengthSeconds?: number;
  recordingId?: string;
}

/** A release with its track list. */
export interface MusicBrainzReleaseDetails extends MusicBrainzRelease {
  artist?: string;
  tracks: MusicBrainzTrack[];
}

const present = (value: string | null | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const yearOf = (date: string | null | undefined) => {
  const match = /^(\d{4})/.exec(date ?? '');
  const year = match ? Number(match[1]) : undefined;
  return year !== undefined && year >= 1800 ? year : undefined;
};

const fullDate = (date: string | null | undefined) =>
  date && /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date) ? date : undefined;

/** A partial date sorts after the full dates it could be. Unknown dates sort last. */
const dateOrder = (date: string | undefined) => (date ?? '').padEnd(10, '~');

/** By code unit, so `~` sorts after digits as it does in ASCII. */
const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

const creditOf = (credit: MusicBrainzArtistCredit | null | undefined) => {
  const name = (credit ?? [])
    .map((part) => `${part.name ?? part.artist?.name ?? ''}${part.joinphrase ?? ''}`)
    .join('');
  return present(name);
};

const artistIdsOf = (credit: MusicBrainzArtistCredit | null | undefined) =>
  (credit ?? []).flatMap((part) => (part.artist ? [part.artist.id] : []));

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;

export const artistOf = (answer: MusicBrainzArtistAnswer): MusicBrainzArtist | undefined => {
  const name = present(answer.name);
  if (!name) return undefined;
  return {
    id: answer.id,
    name,
    ...optional('sortName', present(answer['sort-name'])),
    ...optional('disambiguation', present(answer.disambiguation)),
    ...optional('type', present(answer.type)),
    ...optional('country', present(answer.country)),
    ...optional('beginYear', yearOf(answer['life-span']?.begin)),
    ...optional('endYear', yearOf(answer['life-span']?.end)),
  };
};

/** The front cover's 500 pixel copy, else the largest there is. */
export const posterOf = (art: CoverArt): string | undefined => {
  const front = art.images.find((image) => image.front) ?? art.images[0];
  if (!front) return undefined;
  const sizes = front.thumbnails;
  return sizes?.['500'] ?? sizes?.large ?? sizes?.['1200'] ?? front.image ?? undefined;
};

export const albumOf = (
  group: MusicBrainzReleaseGroup,
  posterUrl?: string,
): MusicBrainzAlbum | undefined => {
  const name = present(group.title);
  if (!name) return undefined;
  const date = group['first-release-date'];
  const title: MetadataTitle = {
    mediaType: 'music',
    title: name,
    alternativeTitles: [],
    externalIds: { musicbrainz: group.id },
    ...optional('year', yearOf(date)),
    ...optional('releaseDate', fullDate(date)),
    ...optional('posterUrl', posterUrl),
  };
  return {
    title,
    ...optional('artist', creditOf(group['artist-credit'])),
    artistIds: artistIdsOf(group['artist-credit']),
    ...optional('primaryType', present(group['primary-type'])),
    secondaryTypes: group['secondary-types'] ?? [],
    ...optional('disambiguation', present(group.disambiguation)),
  };
};

export const releaseOf = (release: MusicBrainzReleaseSummary): MusicBrainzRelease => {
  const media = release.media ?? [];
  return {
    id: release.id,
    title: present(release.title) ?? '',
    ...optional('status', present(release.status)),
    ...optional('date', present(release.date)),
    ...optional('country', present(release.country)),
    ...optional('disambiguation', present(release.disambiguation)),
    formats: media.flatMap((medium) => present(medium.format) ?? []),
    discCount: media.length,
    trackCount: media.reduce((total, medium) => total + (medium['track-count'] ?? 0), 0),
  };
};

export const releaseDetailsOf = (release: MusicBrainzReleaseAnswer): MusicBrainzReleaseDetails => {
  const tracks = (release.media ?? []).flatMap((medium, index) => {
    const discNumber = medium.position && medium.position >= 1 ? medium.position : index + 1;
    return (medium.tracks ?? []).flatMap((track): MusicBrainzTrack[] => {
      const title = present(track.title) ?? present(track.recording?.title);
      // Position 0 is a hidden track before the first, in the pregap.
      if (!title || !track.position || track.position < 1) return [];
      const length = track.length ?? track.recording?.length;
      return [
        {
          discNumber,
          trackNumber: track.position,
          title,
          ...optional('number', present(track.number)),
          ...optional(
            'lengthSeconds',
            length && length > 0 ? Math.round(length / 1000) : undefined,
          ),
          ...optional('recordingId', track.recording?.id),
        },
      ];
    });
  });
  return {
    ...releaseOf({
      ...release,
      media: (release.media ?? []).map((medium) => ({
        position: medium.position,
        format: medium.format,
        'track-count': medium.tracks?.length ?? 0,
      })),
    }),
    ...optional('artist', creditOf(release['artist-credit'])),
    tracks,
  };
};

/**
 * The edition whose track list stands for the album: an official one, with the track count most
 * editions have, so bonus tracks and deluxe discs are left out, on the fewest discs, released
 * first. Undefined when there are no editions.
 */
export const mainRelease = (
  releases: readonly MusicBrainzRelease[],
): MusicBrainzRelease | undefined => {
  const official = releases.filter((release) => release.status === 'Official');
  const pool = (official.length > 0 ? official : releases).filter(
    (release) => release.trackCount > 0,
  );
  const counts = new Map<number, number>();
  for (const { trackCount } of pool) counts.set(trackCount, (counts.get(trackCount) ?? 0) + 1);
  const usual = [...counts].sort(([a, many], [b, more]) => more - many || a - b)[0]?.[0];
  return pool
    .filter((release) => release.trackCount === usual)
    .sort(
      (left, right) =>
        left.discCount - right.discCount ||
        compare(dateOrder(left.date), dateOrder(right.date)) ||
        compare(left.id, right.id),
    )[0];
};

/** The tracks as the contract has them. */
export const metadataTracks = (tracks: readonly MusicBrainzTrack[]): MetadataTrack[] =>
  tracks.map(({ discNumber, trackNumber, title }) => ({ discNumber, trackNumber, title }));
