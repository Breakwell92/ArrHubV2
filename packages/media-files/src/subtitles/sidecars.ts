import { randomUUID } from 'node:crypto';
import { readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';

/** The subtitle formats recognised beside a video. */
export const subtitleExtensions = ['.srt', '.vtt', '.ass', '.ssa', '.sub', '.idx', '.sup'];
/** The formats the built-in player can show, after SRT becomes WebVTT. */
export const playableExtensions = ['.srt', '.vtt'];

/** A subtitle file beside a video, as its name describes it. */
export interface Sidecar {
  fileName: string;
  path: string;
  /** Such as `en`. Absent when the name doesn't say. */
  language?: string;
  forced: boolean;
  hearingImpaired: boolean;
  playable: boolean;
}

// Three-letter codes and English names that may stand for a language in a file name.
const languageWords: Record<string, string> = {
  eng: 'en',
  english: 'en',
  spa: 'es',
  spanish: 'es',
  fre: 'fr',
  fra: 'fr',
  french: 'fr',
  ger: 'de',
  deu: 'de',
  german: 'de',
  ita: 'it',
  italian: 'it',
  jpn: 'ja',
  japanese: 'ja',
  por: 'pt',
  portuguese: 'pt',
  dut: 'nl',
  nld: 'nl',
  dutch: 'nl',
  rus: 'ru',
  russian: 'ru',
  chi: 'zh',
  zho: 'zh',
  chinese: 'zh',
  kor: 'ko',
  korean: 'ko',
};
const forcedWords = new Set(['forced', 'foreign']);
const hearingImpairedWords = new Set(['sdh', 'hi', 'cc']);

const languageOf = (word: string): string | undefined => {
  const lower = word.toLowerCase();
  if (lower in languageWords) return languageWords[lower];
  // Such as `en`, or `pt-BR`.
  return /^[a-z]{2}(-[a-z]{2})?$/i.test(word)
    ? lower.replace(/-(\w+)$/, (_, region: string) => `-${region.toUpperCase()}`)
    : undefined;
};

const stem = (videoPath: string) => basename(videoPath, extname(videoPath));

/**
 * What a sidecar's name says, such as `Movie (2020).en.forced.srt`. Undefined when the name isn't
 * the video's name followed by subtitle details.
 */
export const describeSidecar = (videoPath: string, fileName: string): Sidecar | undefined => {
  const extension = extname(fileName).toLowerCase();
  if (!subtitleExtensions.includes(extension)) return undefined;
  const video = stem(videoPath);
  // Case-blind, as on Windows and as Plex matches.
  if (!fileName.toLowerCase().startsWith(video.toLowerCase())) return undefined;
  const middle = fileName.slice(video.length, fileName.length - extension.length);
  if (middle !== '' && !middle.startsWith('.')) return undefined;
  const words = middle.split('.').filter(Boolean);
  const language = words.map(languageOf).find((code) => code !== undefined);
  return {
    fileName,
    path: join(dirname(videoPath), fileName),
    ...(language !== undefined && { language }),
    forced: words.some((word) => forcedWords.has(word.toLowerCase())),
    hearingImpaired: words.some((word) => hearingImpairedWords.has(word.toLowerCase())),
    playable: playableExtensions.includes(extension),
  };
};

/** The subtitle files beside a video, by name. None when its folder can't be read. */
export const findSidecars = async (videoPath: string): Promise<Sidecar[]> => {
  let names: string[];
  try {
    names = await readdir(dirname(videoPath));
  } catch {
    return [];
  }
  return names
    .sort()
    .map((name) => describeSidecar(videoPath, name))
    .filter((sidecar) => sidecar !== undefined);
};

const isEnglish = (language: string | undefined) => language?.split('-')[0] === 'en';

/** Whether there are English subtitles for the whole film, not only the foreign parts. */
export const hasEnglishSidecar = (sidecars: readonly Sidecar[]): boolean =>
  sidecars.some((sidecar) => isEnglish(sidecar.language) && !sidecar.forced);

/**
 * The name Plex reads as the video's subtitles, such as `Movie (2020).en.srt`, or
 * `Movie (2020).en.sdh.srt` for subtitles for the deaf and hard of hearing.
 */
export const sidecarName = (
  videoPath: string,
  { language = 'en', hearingImpaired = false, extension = '.srt' } = {},
): string => `${stem(videoPath)}.${language}${hearingImpaired ? '.sdh' : ''}${extension}`;

export class SidecarExistsError extends Error {
  override readonly name = 'SidecarExistsError';
}

/**
 * Saves a subtitle beside the video. Writes a temporary file first, so a half-written subtitle is
 * never seen. Never replaces a file that is already there.
 */
export const saveSidecar = async (
  videoPath: string,
  content: Uint8Array,
  options: { language?: string; hearingImpaired?: boolean } = {},
): Promise<Sidecar> => {
  const fileName = sidecarName(videoPath, options);
  const path = join(dirname(videoPath), fileName);
  const existing = await findSidecars(videoPath);
  if (existing.some((sidecar) => sidecar.fileName.toLowerCase() === fileName.toLowerCase())) {
    throw new SidecarExistsError(`${fileName} is already there`);
  }
  const temporary = join(dirname(videoPath), `.${fileName}.${randomUUID()}.part`);
  try {
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  const saved = describeSidecar(videoPath, fileName);
  if (!saved) throw new Error(`${fileName} is not a subtitle name`);
  return saved;
};
