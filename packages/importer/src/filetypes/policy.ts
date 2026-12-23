// Which files of a torrent are worth downloading, by what kind of title it is for.
import type { GamePlatform, MediaType, TorrentFile } from '@arrhub/contracts';

// Every format a media module imports must be in here, or its downloads would be refused.
const VIDEO = [
  ...['3gp', 'asf', 'avi', 'divx', 'evo', 'f4v', 'flv', 'm2ts', 'm2v', 'm4v', 'mkv', 'mov'],
  ...['mp4', 'mpe', 'mpeg', 'mpg', 'mts', 'ogm', 'ogv', 'rm', 'rmvb', 'ts', 'vob', 'webm', 'wmv'],
];
const AUDIO = [
  ...['aac', 'ac3', 'aif', 'aiff', 'alac', 'ape', 'dff', 'dsf', 'dts', 'dtshd', 'eac3', 'flac'],
  ...['m4a', 'm4b', 'mka', 'mp2', 'mp3', 'mpc', 'oga', 'ogg', 'opus', 'shn', 'tak', 'thd', 'tta'],
  ...['wav', 'wma', 'wv'],
];
const SUBTITLES = ['ass', 'idx', 'smi', 'srt', 'ssa', 'sub', 'sup', 'ttml', 'vtt'];
const IMAGES = ['avif', 'bmp', 'gif', 'jpeg', 'jpg', 'png', 'tbn', 'tif', 'tiff', 'webp'];
const TEXT = ['accurip', 'cue', 'ffp', 'log', 'm3u', 'm3u8', 'md5', 'nfo', 'sfv', 'txt', 'xml'];

const video: ReadonlySet<string> = new Set(VIDEO);
const audio: ReadonlySet<string> = new Set(AUDIO);
const extras: ReadonlySet<string> = new Set([...IMAGES, ...TEXT]);
const media: ReadonlySet<string> = new Set([...VIDEO, ...AUDIO, ...SUBTITLES, ...extras]);

/** What runs when it is opened on a computer. */
const programs: ReadonlySet<string> = new Set([
  ...['bat', 'cmd', 'com', 'cpl', 'exe', 'hta', 'lnk', 'msi', 'pif', 'ps1', 'reg', 'scr'],
  ...['vbe', 'vbs', 'wsf', 'wsh'],
]);

/** Games for these come with programs of their own. */
const programPlatforms: ReadonlySet<GamePlatform> = new Set<GamePlatform>([
  'windows',
  'macos',
  'linux',
  'xbox_one',
  'xbox_series',
  'other',
]);

const nameOf = (path: string) => path.split('/').at(-1) ?? path;
const extensionOf = (path: string) => /\.([^.]+)$/.exec(nameOf(path))?.[1]?.trim().toLowerCase();
const isOneOf = (path: string, extensions: ReadonlySet<string>) => {
  const extension = extensionOf(path);
  return extension !== undefined && extensions.has(extension);
};

const isSample = (path: string) =>
  /(?:^|\/)samples?\//i.test(path) ||
  /^sample[-_. ]|(?:^|[-_. ])sample$/i.test(nameOf(path).replace(/\.[^.]+$/, ''));

export type FileDecision =
  /** `skip` holds the files not to download. */
  { action: 'download'; skip: TorrentFile[] } | { action: 'refuse'; reason: string };

/** The file types there are, most common first, such as ".rar and .exe". */
const typesIn = (files: readonly TorrentFile[]): string => {
  const counts = new Map<string, number>();
  for (const { path } of files) {
    const extension = extensionOf(path);
    const type = extension === undefined ? 'files without a type' : `.${extension.slice(0, 12)}`;
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const types = [...counts].sort((a, b) => b[1] - a[1]).map(([type]) => type);
  const shown = types.slice(0, 3);
  const last = shown.pop() ?? '';
  return shown.length === 0 ? last : `${shown.join(', ')} and ${last}`;
};

/**
 * Films, series, anime and music take only video, audio, subtitles, pictures and text, and a
 * release with none of the media it is for is refused: a program posing as an episode, or an
 * archive, which can't be imported. Games come in too many formats to list, so one is only kept
 * from bringing programs to a platform that can't run them.
 */
export function decideFiles(
  files: readonly TorrentFile[],
  mediaType: MediaType,
  platform?: GamePlatform,
): FileDecision {
  if (mediaType === 'game') {
    if (platform === undefined || programPlatforms.has(platform)) {
      return { action: 'download', skip: [] };
    }
    const skip = files.filter(({ path }) => isOneOf(path, programs));
    const game = files.some(({ path }) => !isOneOf(path, programs) && !isOneOf(path, extras));
    return skip.length > 0 && !game
      ? { action: 'refuse', reason: `It has no game files, only ${typesIn(skip)}` }
      : { action: 'download', skip };
  }
  const [needed, name] = mediaType === 'music' ? [audio, 'audio'] : [video, 'video'];
  if (!files.some(({ path }) => isOneOf(path, needed) && !isSample(path))) {
    const others = files.filter(({ path }) => !isOneOf(path, extras) && !isSample(path));
    return {
      action: 'refuse',
      reason: `It has no ${name} files, only ${typesIn(others.length > 0 ? others : files)}`,
    };
  }
  return { action: 'download', skip: files.filter(({ path }) => !isOneOf(path, media)) };
}
