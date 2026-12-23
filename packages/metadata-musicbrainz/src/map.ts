import type {
  MetadataAlbum,
  MetadataAlbumEdition,
  MetadataAlbumEditionDetails,
  MetadataAlbumTrack,
  MetadataArtist,
  MetadataTitle,
  MetadataTrack,
  MetadataTrackMatch,
} from '@arrhub/contracts';
import type {
  CoverArt,
  MusicBrainzArtistAnswer,
  MusicBrainzArtistCredit,
  MusicBrainzRecordings,
  MusicBrainzReleaseAnswer,
  MusicBrainzReleaseGroup,
  MusicBrainzReleaseSummary,
} from './schemas.js';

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

export const artistOf = (answer: MusicBrainzArtistAnswer): MetadataArtist | undefined => {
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
): MetadataAlbum | undefined => {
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

export const releaseOf = (release: MusicBrainzReleaseSummary): MetadataAlbumEdition => {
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

export const releaseDetailsOf = (
  release: MusicBrainzReleaseAnswer,
): MetadataAlbumEditionDetails => {
  const albumArtist = creditOf(release['artist-credit']);
  const tracks = (release.media ?? []).flatMap((medium, index) => {
    const discNumber = medium.position && medium.position >= 1 ? medium.position : index + 1;
    return (medium.tracks ?? []).flatMap((track): MetadataAlbumTrack[] => {
      const title = present(track.title) ?? present(track.recording?.title);
      // Position 0 is a hidden track before the first, in the pregap.
      if (!title || !track.position || track.position < 1) return [];
      const length = track.length ?? track.recording?.length;
      // Only when it isn't the album's, as with a guest.
      const credit = creditOf(track['artist-credit']);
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
          ...optional('artist', credit === albumArtist ? undefined : credit),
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
    ...optional('artist', albumArtist),
    artistIds: artistIdsOf(release['artist-credit']),
    tracks,
  };
};

/**
 * The edition whose track list stands for the album: an official one, with the track count most
 * editions have, so bonus tracks and deluxe discs are left out, on the fewest discs, released
 * first. Undefined when there are no editions.
 */
export const mainRelease = (
  releases: readonly MetadataAlbumEdition[],
): MetadataAlbumEdition | undefined => {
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

/** The tracks as `getChildren` has them. */
export const metadataTracks = (tracks: readonly MetadataAlbumTrack[]): MetadataTrack[] =>
  tracks.map(({ discNumber, trackNumber, title, lengthSeconds }) => ({
    discNumber,
    trackNumber,
    title,
    ...optional('lengthSeconds', lengthSeconds),
  }));

/** Albums given for a song. Stand by Me is on hundreds, nearly all of them compilations. */
const maxAlbums = 30;

const typeOrder = ['Album', 'EP', 'Single'];

/** The artist's own albums, then EPs, singles and the rest, then compilations and the like. */
const albumRank = (album: MetadataAlbum, artistIds: readonly string[]) => {
  const type = typeOrder.indexOf(album.primaryType ?? '');
  const own = album.artistIds.some((id) => artistIds.includes(id));
  return (
    (own ? 0 : 20) +
    (album.secondaryTypes.length > 0 ? 10 : 0) +
    (type === -1 ? typeOrder.length : type)
  );
};

/** The words of a name for comparing, without case, accents, apostrophes or punctuation. */
export const wordsOf = (text: string): string[] =>
  text
    .normalize('NFKD')
    .replace(/[\p{M}'’‘`]/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether the title is what was asked for, with no words of its own, so that "Creep" comes before
 * "Creep (acoustic)" and "Creep Creep". A word in neither the title nor the artist means MusicBrainz
 * matched another name of the song, such as "Gurenge" for 紅蓮華, which is as good.
 */
const isAskedFor = (asked: readonly string[], title: string, artist: string | undefined) => {
  const own = wordsOf(title);
  const known = new Set([...own, ...wordsOf(artist ?? '')]);
  if (asked.some((word) => word !== 'by' && !known.has(word))) return true;
  const left = [...asked];
  return own.every((word) => {
    const at = left.indexOf(word);
    if (at !== -1) left.splice(at, 1);
    return at !== -1;
  });
};

/**
 * The songs of a recording search. MusicBrainz has a recording for each take, remaster and live
 * version, so those with the same title and artist are told as one song, with the albums of all of
 * them. Songs called what was asked for come first, and of those the one with the most editions,
 * which is the best known: MusicBrainz's own score puts covers and namesakes above it. Bootlegs count only for a song that has nothing else.
 */
export const trackMatchesOf = (
  recordings: MusicBrainzRecordings,
  text: string,
): MetadataTrackMatch[] => {
  const asked = wordsOf(text);
  const songs = new Map<string, MusicBrainzRecordings>();
  for (const recording of recordings) {
    const title = present(recording.title);
    if (!title) continue;
    const key = `${wordsOf(title).join(' ') || title}\n${artistIdsOf(recording['artist-credit']).join()}`;
    songs.set(key, [...(songs.get(key) ?? []), recording]);
  }
  return [...songs.values()]
    .flatMap((takes) => {
      const [best] = takes;
      const title = present(best?.title);
      if (!best || !title) return [];
      const artistIds = artistIdsOf(best['artist-credit']);
      const all = takes.flatMap((take) => take.releases ?? []);
      const released = all.filter(({ status }) => status !== 'Bootleg');
      const releases = released.length > 0 ? released : all;

      const albums = new Map<string, MetadataAlbum>();
      // Earliest first, so an album has the date of its first edition with the song.
      for (const release of releases.toSorted((a, b) =>
        compare(dateOrder(a.date ?? undefined), dateOrder(b.date ?? undefined)),
      )) {
        const group = release['release-group'];
        if (!group || albums.has(group.id)) continue;
        const album = albumOf({
          ...group,
          disambiguation: undefined,
          'first-release-date': release.date,
          // Given only when it isn't the song's, as on a compilation.
          'artist-credit': release['artist-credit'] ?? best['artist-credit'],
        });
        if (album) albums.set(group.id, album);
      }
      if (albums.size === 0) return [];
      // Stable, so the oldest comes first of each kind.
      const sorted = [...albums.values()].sort(
        (a, b) => albumRank(a, artistIds) - albumRank(b, artistIds),
      );
      const length = takes.find((take) => (take.length ?? 0) > 0)?.length;
      const match: MetadataTrackMatch = {
        recordingId: best.id,
        title,
        ...optional('artist', creditOf(best['artist-credit'])),
        artistIds,
        ...optional('lengthSeconds', length ? Math.round(length / 1000) : undefined),
        albums: sorted.slice(0, maxAlbums),
      };
      return [{ match, exact: isAskedFor(asked, title, match.artist), editions: releases.length }];
    })
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.editions - a.editions)
    .map(({ match }) => match);
};
