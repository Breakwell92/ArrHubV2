import type { Episode, FileEntry, ImportFile, LibraryItem } from '@arrhub/contracts';
import { discCount, placeOf } from './album.js';
import type { AlbumFacts } from './album.js';
import { cleanName, findSequence, musicWords, sameName, withoutBrackets } from './clean.js';

export const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
  'aac',
  'aif',
  'aiff',
  'alac',
  'ape',
  'dff',
  'dsf',
  'flac',
  'm4a',
  'mp3',
  'oga',
  'ogg',
  'opus',
  'wav',
  'wma',
  'wv',
]);

const DISC_FOLDER = /^(?:cd|dis[ck]|disco|disque|side)[\s._-]*(\d{1,2})(?![\d])/i;
// "1-01 Title", "1.01 Title" and "Disc 1 - 01 Title".
const DISC_AND_TRACK = /^(?:(?:cd|dis[ck])[\s._-]*)?(\d{1,2})[-.](\d{1,3})(?=[\s._-]|$)/i;
const LEADING_NUMBER = /^(\d{1,3})(?=[\s._)\]-]|$)/;
// "Artist - Album - 03 - Title"
const NUMBER_BETWEEN = /(?:^|\s)-\s(\d{1,3})\s-\s/;

const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase();
const nameOf = (path: string) => path.split('/').at(-1) ?? path;
const stemOf = (path: string) => nameOf(path).replace(/\.[^.]+$/, '');

/** Audio, without macOS's resource forks and samples. */
const isAudio = (path: string) => {
  const extension = extensionOf(path);
  if (extension === undefined || !AUDIO_EXTENSIONS.has(extension)) return false;
  return !nameOf(path).startsWith('._') && !/(?:^|\/)samples?\//i.test(path);
};

/** The folder that holds the album: a disc's folder belongs to the album's. */
const albumFolderOf = (path: string) => {
  const folders = path.split('/').slice(0, -1);
  if (DISC_FOLDER.test(folders.at(-1) ?? '')) folders.pop();
  return folders.join('/');
};

const discFolderOf = (path: string) => {
  const folder = path.split('/').at(-2) ?? '';
  const disc = DISC_FOLDER.exec(folder)?.[1];
  return disc === undefined ? undefined : Number(disc);
};

/** Whether a folder's name names the album: its words in order, and its year when it gives one. */
const namesAlbum = (folder: string, item: LibraryItem) => {
  const name = folder.split('/').at(-1) ?? folder;
  const words = musicWords(name);
  const titles = [item.title.title, withoutBrackets(item.title.title)].map(musicWords);
  if (!titles.some((title) => findSequence(words, title) !== undefined)) return false;
  const years = [...name.matchAll(/(?<!\d)((?:19|20)\d{2})(?!\d)/g)].map(([, year]) =>
    Number(year),
  );
  const { year } = item.title;
  return (
    year === undefined || years.length === 0 || years.some((found) => Math.abs(found - year) <= 1)
  );
};

interface Read {
  disc?: number;
  track?: number;
  title: string;
}

/** The disc, track number and title a file's name gives. */
const readName = (path: string, discs: number, facts: AlbumFacts | undefined): Read => {
  const stem = stemOf(path).replace(/_/g, ' ').trim();
  const folderDisc = discFolderOf(path);
  const both = DISC_AND_TRACK.exec(stem);
  if (both?.[1] !== undefined && both[2] !== undefined && Number(both[1]) <= Math.max(discs, 9)) {
    return {
      disc: folderDisc ?? Number(both[1]),
      track: Number(both[2]),
      title: stem.slice(both[0].length),
    };
  }
  const leading = LEADING_NUMBER.exec(stem)?.[1];
  const between = leading === undefined ? NUMBER_BETWEEN.exec(stem) : undefined;
  const digits = leading ?? between?.[1];
  const title =
    leading !== undefined
      ? stem.slice(leading.length)
      : between
        ? stem.slice(between.index + between[0].length)
        : stem;
  if (digits === undefined) return { ...(folderDisc !== undefined && { disc: folderDisc }), title };
  let number = Number(digits);
  let disc = folderDisc;
  // "101" is disc 1, track 1, on an album of several discs.
  if (disc === undefined && digits.length === 3 && discs > 1 && facts !== undefined) {
    const first = Number(digits[0]);
    const rest = Number(digits.slice(1));
    if (first >= 1 && first <= discs && rest >= 1) {
      disc = first;
      number = rest;
    }
  }
  return { ...(disc !== undefined && { disc }), track: number, title };
};

const tidyTitle = (title: string) => title.replace(/^[\s.\-_)\]]+/, '').trim();

/** The track a file is, by its numbers, else its title. A title that names another track wins. */
const trackFor = (
  read: Read,
  item: LibraryItem,
  facts: AlbumFacts | undefined,
  numberedAcross: boolean,
): Episode | undefined => {
  // Without a disc, a track is on the first, unless the numbers run on across the discs.
  const disc = read.disc ?? 1;
  const byNumber =
    read.track === undefined
      ? undefined
      : item.episodes.find((episode) => {
          if (numberedAcross && read.disc === undefined)
            return episode.episodeNumber === read.track;
          const place = placeOf(episode, facts);
          return place.discNumber === disc && place.trackNumber === read.track;
        });
  const title = tidyTitle(read.title);
  const byTitle =
    title === ''
      ? undefined
      : item.episodes.filter(
          (episode) =>
            episode.title !== undefined &&
            (sameName(title, episode.title) ||
              cleanName(title).endsWith(` ${cleanName(episode.title)}`)),
        );
  if (byTitle?.length === 1 && byTitle[0] !== byNumber) {
    const [only] = byTitle;
    // Numbers win when the name's title is only the end of the track's, as a short title can be.
    if (byNumber === undefined || !sameName(title, byNumber.title ?? '')) return only;
  }
  return byNumber;
};

/**
 * The album's audio files, each with its track. From a discography, only the folder named after
 * the album; none when no folder is. Files the album has no track for, such as bonus tracks of
 * another edition, are kept without one. When two files are one track, as with FLAC and MP3 side
 * by side, the larger is kept.
 */
export function selectMusicFiles(
  files: readonly FileEntry[],
  item: LibraryItem,
  facts: AlbumFacts | undefined,
): ImportFile[] {
  const audio = files.filter(({ path }) => isAudio(path));
  const folders = [...new Set(audio.map(({ path }) => albumFolderOf(path)))];
  const kept =
    folders.length <= 1 ? audio : audio.filter(({ path }) => namesAlbum(albumFolderOf(path), item));
  if (kept.length === 0) return [];

  const discs = discCount(facts);
  const reads = kept.map((file) => ({ file, read: readName(file.path, discs, facts) }));
  // Numbers that run on across the discs, as 1 to 23 on a two-disc album, place a track alone.
  const numbers = reads.flatMap(({ read }) => (read.track === undefined ? [] : [read.track]));
  const numberedAcross =
    discs > 1 &&
    reads.every(({ read }) => read.disc === undefined) &&
    new Set(numbers).size === numbers.length &&
    Math.max(0, ...numbers) >
      (facts?.tracks.filter(({ discNumber }) => discNumber === 1).length ?? 0);

  const chosen = new Map<string, ImportFile>();
  const loose: ImportFile[] = [];
  for (const { file, read } of reads) {
    const episode = trackFor(read, item, facts, numberedAcross);
    if (episode === undefined) {
      loose.push({ file, episodes: [] });
      continue;
    }
    const other = chosen.get(episode.id);
    if (other === undefined || file.sizeBytes > other.file.sizeBytes) {
      chosen.set(episode.id, { file, episodes: [episode] });
    }
  }
  return [...chosen.values(), ...loose].sort((a, b) => a.file.path.localeCompare(b.file.path));
}
