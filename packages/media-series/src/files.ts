import type { FileEntry, ImportFile, LibraryItem, ReleaseParser } from '@arrhub/contracts';
import { seriesReleaseParser } from '@arrhub/parser';
import { findReleaseEpisodes } from './match.js';

const VIDEO = new Set([
  'avi',
  'divx',
  'flv',
  'm2ts',
  'm4v',
  'mkv',
  'mov',
  'mp4',
  'mpeg',
  'mpg',
  'ogm',
  'ts',
  'webm',
  'wmv',
]);

// Folders that hold extras, as Plex, Jellyfin and most releases name them.
const EXTRA_FOLDERS = new Set([
  'behind the scenes',
  'deleted scenes',
  'extras',
  'featurettes',
  'interviews',
  'other',
  'sample',
  'samples',
  'scenes',
  'shorts',
  'trailers',
]);
const EXTRA_NAME =
  /(?:^|[-_. ])sample(?:[-_. ]|$)|-(?:behindthescenes|deleted|featurette|interview|other|scene|short|trailer)$/i;

const extensionOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
const stem = (name: string) => name.replace(/\.[^.]+$/, '');

const isExtra = (path: string) => {
  const parts = path.split('/');
  const name = parts.at(-1) ?? '';
  return (
    parts.slice(0, -1).some((folder) => EXTRA_FOLDERS.has(folder.toLowerCase())) ||
    EXTRA_NAME.test(stem(name))
  );
};

/** The episodes a name gives, if it names episodes rather than a whole season. */
const named = (name: string, item: LibraryItem, parser: ReleaseParser) => {
  const release = parser.parse(name);
  const { episodes, airDate, absoluteEpisodes } = release;
  if (episodes.length === 0 && airDate === undefined && absoluteEpisodes.length === 0) return [];
  const lookup = findReleaseEpisodes(release, item.episodes);
  return lookup.found ? lookup.episodes : [];
};

/** The episodes a file holds, by its name, or else by its folder's. */
const episodesOf = (path: string, item: LibraryItem, parser: ReleaseParser) => {
  const parts = path.split('/');
  const byName = named(stem(parts.at(-1) ?? ''), item, parser);
  const folder = parts.at(-2);
  return byName.length > 0 || folder === undefined ? byName : named(folder, item, parser);
};

/**
 * Each video that names episodes of the series, without samples and extras. When two files hold
 * the same episode, the larger one is kept. Anime passes its own parser.
 */
export function selectEpisodeFiles(
  files: readonly FileEntry[],
  item: LibraryItem,
  parser: ReleaseParser = seriesReleaseParser,
): ImportFile[] {
  const videos = files
    .filter(({ path }) => {
      const extension = extensionOf(path);
      return extension !== undefined && VIDEO.has(extension) && !isExtra(path);
    })
    .toSorted((a, b) => b.sizeBytes - a.sizeBytes);
  const taken = new Set<string>();
  const chosen: ImportFile[] = [];
  for (const file of videos) {
    const episodes = episodesOf(file.path, item, parser);
    if (episodes.length === 0 || episodes.some(({ id }) => taken.has(id))) continue;
    for (const { id } of episodes) taken.add(id);
    chosen.push({ file, episodes });
  }
  return chosen.toSorted((a, b) => a.file.path.localeCompare(b.file.path));
}
