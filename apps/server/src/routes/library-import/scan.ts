import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import type { Episode, EpisodeId, LibraryImportMediaType, ParsedRelease } from '@arrhub/contracts';
import { animeReleaseParser, filmReleaseParser, seriesReleaseParser } from '@arrhub/parser';

const videoExtensions = new Set([
  '.mkv',
  '.mp4',
  '.m4v',
  '.avi',
  '.mov',
  '.wmv',
  '.ts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.webm',
]);
// A title's folder holds seasons and maybe extras below it, and nothing deeper is a title's file.
const deepest = 4;

export interface VideoFile {
  path: string;
  sizeBytes: number;
}

/** What the scan reads from the disk, so a test can stand in another. */
export interface Disk {
  /** The folders directly inside a folder, by name. Links are left out. */
  folders(path: string): Promise<string[]>;
  /** The video files in a folder and the folders below it, not following links. */
  videoFiles(path: string): Promise<VideoFile[]>;
}

const isVideo = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 && videoExtensions.has(name.slice(dot).toLowerCase());
};

export const realDisk: Disk = {
  folders: async (path) =>
    (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(({ name }) => name),
  videoFiles: async (path) => {
    const found: VideoFile[] = [];
    const walk = async (folder: string, depth: number) => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const full = join(folder, entry.name);
        if (entry.isDirectory() && depth < deepest) await walk(full, depth + 1);
        else if (entry.isFile() && isVideo(entry.name)) {
          found.push({ path: full, sizeBytes: (await stat(full)).size });
        }
      }
    };
    await walk(path, 1);
    return found.sort((a, b) => a.path.localeCompare(b.path));
  },
};

const parsers = {
  film: filmReleaseParser,
  series: seriesReleaseParser,
  anime: animeReleaseParser,
} as const;

/** The title and year a folder's name gives, such as "Apex (2026)". */
export const readFolderName = (
  mediaType: LibraryImportMediaType,
  name: string,
): { title: string; year?: number } => {
  const parsed = parsers[mediaType].parse(name);
  const title = parsed.title?.trim() || name.trim();
  return { title, ...(parsed.year !== undefined && { year: parsed.year }) };
};

/** The folder directly inside `root` that holds `path`, if any. */
export const topFolder = (root: string, path: string): string | undefined => {
  const between = relative(root, path);
  if (between === '' || between.startsWith('..')) return undefined;
  const [first] = between.split(sep);
  return first === undefined || first === between ? undefined : join(root, first);
};

const seasonFolder = /^(?:season|series|staffel|saison)[\s._-]*(\d{1,3})$/i;

/** The season a file's folder names, such as "Season 2", when its name gives none. */
const seasonFromFolder = (path: string): number | undefined => {
  const match = seasonFolder.exec(basename(dirname(path)));
  if (match?.[1] !== undefined) return Number(match[1]);
  if (/^specials?$/i.test(basename(dirname(path)))) return 0;
  return undefined;
};

// Samples, extras and anime openings and endings are never a film or an episode.
const notMain =
  /(?:^|[\s._\-[(])(?:sample|trailer|featurettes?|extras?|behind[\s._-]the[\s._-]scenes|deleted[\s._-]scenes?|nc(?:op|ed)\d*|op\d*|ed\d*|creditless)(?=$|[\s._\-\])])/i;

/** Whether a file is a sample, an extra or an opening, by its name or a folder it is in. */
export const isExtra = (root: string, path: string): boolean =>
  relative(root, path)
    .split(sep)
    .some((part) => notMain.test(part.replace(/\.[^.]+$/, '')));

// The parts of one film, as in "CD2" or "Part 1".
const filmPart = /(?:^|[\s._-])(?:cd|disc|disk|part|pt)[\s._-]*\d(?=$|[\s._-])/i;

/** The files of a film folder to record: its biggest, and any other part of it. */
export const filmFiles = <File extends VideoFile>(root: string, files: readonly File[]): File[] => {
  const main = files.filter((file) => !isExtra(root, file.path));
  const [biggest] = main.toSorted((a, b) => b.sizeBytes - a.sizeBytes);
  if (!biggest) return [];
  const parts = main.filter((file) => filmPart.test(basename(file.path).replace(/\.[^.]+$/, '')));
  return parts.length > 1 && parts.includes(biggest) ? parts : [biggest];
};

/** The episodes of a title a video file holds, by its name and folder. Empty when none is known. */
export const episodesOfFile = (
  mediaType: 'series' | 'anime',
  path: string,
  episodes: readonly Pick<Episode, 'id' | 'seasonNumber' | 'episodeNumber' | 'absoluteNumber'>[],
): EpisodeId[] => {
  const name = basename(path).replace(/\.[^.]+$/, '');
  const parsed: ParsedRelease = parsers[mediaType].parse(name);
  const season = parsed.seasons.length === 1 ? parsed.seasons[0] : seasonFromFolder(path);
  if (season !== undefined && parsed.episodes.length > 0) {
    return parsed.episodes.flatMap((number) =>
      episodes
        .filter((one) => one.seasonNumber === season && one.episodeNumber === number)
        .map(({ id }) => id),
    );
  }
  // In a season folder, a name may give only the episode, as in "02 - Title", "02.Title" or
  // "E02", but not "12 Monkeys - 05".
  const bare = /^(?:e|ep|episode)?[\s._-]*(\d{1,3})(?:\s+-\s|\.|\s*$)/i.exec(name)?.[1];
  if (season !== undefined && parsed.episodes.length === 0 && bare !== undefined) {
    return episodes
      .filter((one) => one.seasonNumber === season && one.episodeNumber === Number(bare))
      .map(({ id }) => id);
  }
  if (parsed.absoluteEpisodes.length > 0) {
    // In a season folder after the first, "05" is that season's fifth episode.
    const inSeason =
      season !== undefined && season > 1
        ? parsed.absoluteEpisodes.flatMap((number) =>
            episodes
              .filter((one) => one.seasonNumber === season && one.episodeNumber === number)
              .map(({ id }) => id),
          )
        : [];
    if (inSeason.length > 0) return inSeason;
    return parsed.absoluteEpisodes.flatMap((number) =>
      episodes.filter((one) => one.absoluteNumber === number).map(({ id }) => id),
    );
  }
  return [];
};
