import type { LibraryItem, ParsedRelease, ReleaseMatch } from '@arrhub/contracts';
import type { AlbumFacts } from './album.js';
import { cleanName, findSequence, musicWords, sameName } from './clean.js';

/** How far before the album's year a release may say it is from, for a year read loosely. */
const YEAR_SLACK = 1;

// Words that may follow an album's name in a release name the parser couldn't split.
const AFTER_ALBUM = new Set([
  'aac',
  'alac',
  'cd',
  'deluxe',
  'discography',
  'edition',
  'expanded',
  'flac',
  'lossless',
  'lp',
  'm4a',
  'mp3',
  'ogg',
  'opus',
  'remaster',
  'remastered',
  'vinyl',
  'web',
]);
const followsAlbum = (word: string | undefined) =>
  word === undefined ||
  AFTER_ALBUM.has(word) ||
  /^(?:19|20)\d{2}$/.test(word) ||
  /^\d+(?:bit|cd|kbps|khz)$/.test(word) ||
  /^v[0-2]$/.test(word);

/**
 * Whether the release name holds the artist then the album, word for word, and nothing more of
 * the album's name after it. It finds an album in a name the parser couldn't split, as when the
 * artist's name has a hyphen in a scene name, as "Jay-Z" does.
 */
const namesBoth = (rawTitle: string, artist: string, album: string) => {
  const end = findSequence(musicWords(rawTitle), [...musicWords(artist), ...musicWords(album)]);
  return end !== undefined && followsAlbum(musicWords(rawTitle)[end]);
};

const isVarious = (artist: string) => cleanName(artist) === 'various artists';

/**
 * A release is the album when its album and artist match the album's, and it isn't from before
 * the album came out. A later year is accepted, as a reissue or a vinyl pressing carries its own.
 * A discography by the artist that spans the album's year matches too: the import takes the
 * album's folder from it. Every track counts as held.
 *
 * Reasons name only what the release says.
 */
export function matchMusicRelease(
  release: ParsedRelease,
  item: LibraryItem,
  facts: AlbumFacts | undefined,
): ReleaseMatch {
  const { title, year } = item.title;
  const artist = facts?.artist;
  const music = release.music;
  const held = { matches: true as const, episodes: item.episodes };

  if (music?.discography === true) {
    if (artist === undefined || music.artist === undefined) {
      return { matches: false, reason: 'a discography without an artist to check' };
    }
    if (!sameName(music.artist, artist) || isVarious(artist)) {
      return { matches: false, reason: `a discography of another artist: ${music.artist}` };
    }
    const { fromYear, toYear } = music;
    const outside =
      year !== undefined &&
      ((fromYear !== undefined && year < fromYear - YEAR_SLACK) ||
        (toYear !== undefined && year > toYear + YEAR_SLACK));
    if (outside) {
      return {
        matches: false,
        reason: `a discography of ${String(fromYear ?? '')}-${String(toYear ?? '')}, without this album`,
      };
    }
    return held;
  }

  const tooEarly = () =>
    release.year !== undefined && year !== undefined && release.year < year - YEAR_SLACK;
  const albumMatches = release.title !== undefined && sameName(release.title, title);
  const artistMatches =
    music?.artist === undefined || artist === undefined || sameName(music.artist, artist);

  if (
    (albumMatches && artistMatches) ||
    (artist !== undefined && namesBoth(release.rawTitle, artist, title))
  ) {
    if (tooEarly()) {
      return { matches: false, reason: `from before the album came out: ${String(release.year)}` };
    }
    return held;
  }
  if (release.title === undefined)
    return { matches: false, reason: 'no album in the release name' };
  if (!albumMatches) return { matches: false, reason: `a different album: ${release.title}` };
  return { matches: false, reason: `a different artist: ${music?.artist ?? ''}` };
}
