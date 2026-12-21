import type { FileEntry, LanguageCode } from '@arrhub/contracts';
import { sameLanguages } from '../../verdict/languages.js';
import { readLanguageList, toCodes } from '../details/language-names.js';

/** What a file list says about languages. */
export interface FileReading {
  audio: LanguageCode[];
  subtitles: LanguageCode[];
  confidence: number;
  reasons: string[];
  /** The paths the reading rests on. */
  evidence: string[];
}

interface Hint {
  audio: LanguageCode[];
  confidence: number;
  reason: string;
  paths: string[];
}

/** Confidence per signal, around the 0.8 threshold: only a named track or dub folder settles it. */
export const fileConfidence = {
  audioFile: 0.85,
  namedDubFolder: 0.85,
  dubFolder: 0.7,
  dualAudioNamed: 0.75,
  dualAudio: 0.6,
  /** A track or dub folder that holds fewer episodes than expected. */
  partial: 0.6,
  subtitlesOnly: 0.4,
} as const;

/** A lesser hint that names other audio cuts the confidence by this much. */
const disagreementFactor = 0.8;

const videoExtensions = new Set([
  'mkv',
  'mp4',
  'm4v',
  'avi',
  'mov',
  'wmv',
  'webm',
  'ts',
  'm2ts',
  'mpg',
  'mpeg',
]);
const audioExtensions = new Set(['mka', 'ac3', 'eac3', 'aac', 'flac', 'dts', 'opus']);
const subtitleExtensions = new Set(['ass', 'ssa', 'srt', 'vtt', 'sub', 'sup', 'idx']);

// "Dub", "Eng Dub", "English Dubbed", "[Dub]", but not "Sub" or "Dublin".
const dubFolder = /(?:^|[^a-z])dub(?:bed|s)?(?:[^a-z]|$)/i;
const dualAudio = /(?:dual|multi)[-_. ]?audio/i;

const extension = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
const folders = (path: string) => path.split('/').slice(0, -1);
const fileName = (path: string) => path.split('/').at(-1) ?? path;
const english = toCodes(['en']);

/**
 * Reads a torrent's file list: separate audio tracks named by language, "Dub" folders, dual-audio
 * file names and subtitle files. `expectedEpisodes` lowers a track or folder that holds fewer
 * episodes than the release should. Undefined when the list says nothing about languages.
 */
export function readFiles(
  files: readonly FileEntry[],
  expectedEpisodes?: number,
): FileReading | undefined {
  const videos = files.filter((file) => videoExtensions.has(extension(file.path)));
  const hints = [
    audioFileHint(files, expectedEpisodes),
    dubFolderHint(videos, expectedEpisodes),
    dualAudioHint(files),
  ].filter((hint): hint is Hint => hint !== undefined);
  const subtitles = subtitleFiles(files);
  const counted = countReason(videos.length, expectedEpisodes);

  const lead = hints.reduce<Hint | undefined>(
    (best, hint) => (!best || hint.confidence > best.confidence ? hint : best),
    undefined,
  );
  if (!lead) {
    if (!subtitles.languages.length) return undefined;
    return {
      audio: [],
      subtitles: subtitles.languages,
      confidence: fileConfidence.subtitlesOnly,
      reasons: [`subtitle files only: ${subtitles.languages.join(', ')}`, ...counted],
      evidence: subtitles.paths,
    };
  }

  let confidence = lead.confidence;
  const reasons = [lead.reason];
  const evidence = [...lead.paths];
  for (const hint of hints) {
    if (hint === lead) continue;
    if (sameLanguages(hint.audio, lead.audio)) {
      reasons.push(hint.reason);
    } else {
      confidence *= disagreementFactor;
      reasons.push(`${hint.reason}, which disagrees`);
    }
    evidence.push(...hint.paths);
  }
  if (subtitles.languages.length) {
    reasons.push(`subtitle files: ${subtitles.languages.join(', ')}`);
    evidence.push(...subtitles.paths);
  }
  return {
    audio: [...lead.audio],
    subtitles: subtitles.languages,
    confidence,
    reasons: [...reasons, ...counted],
    evidence,
  };
}

/** Separate audio tracks whose name or folder names a language, such as `Audio/English/01.mka`. */
function audioFileHint(files: readonly FileEntry[], expected?: number): Hint | undefined {
  const named = files.flatMap((file) => {
    if (!audioExtensions.has(extension(file.path))) return [];
    const languages = readLanguageList(file.path.replaceAll('/', ' '));
    return languages.length ? [{ path: file.path, languages }] : [];
  });
  if (!named.length) return undefined;
  const audio = toCodes(named.flatMap(({ languages }) => languages));
  const partial = expected !== undefined && named.length < expected;
  return {
    audio,
    confidence: partial ? fileConfidence.partial : fileConfidence.audioFile,
    reason: partial
      ? `separate ${audio.join(', ')} audio tracks for ${String(named.length)} of ${String(expected)} episodes`
      : `separate ${audio.join(', ')} audio tracks`,
    paths: named.map(({ path }) => path),
  };
}

/** Videos in a folder named for a dub. A folder that names no language is taken as English. */
function dubFolderHint(videos: readonly FileEntry[], expected?: number): Hint | undefined {
  const dubbed = videos.flatMap((file) => {
    const folder = folders(file.path).findLast((name) => dubFolder.test(name));
    return folder === undefined ? [] : [{ path: file.path, folder }];
  });
  const first = dubbed[0];
  if (!first) return undefined;
  const named = readLanguageList(first.folder);
  const audio = named.length ? named : english;
  const partial = expected !== undefined && dubbed.length < expected;
  const confidence = partial
    ? fileConfidence.partial
    : named.length
      ? fileConfidence.namedDubFolder
      : fileConfidence.dubFolder;
  return {
    audio,
    confidence,
    reason: partial
      ? `a "${first.folder}" folder with ${String(dubbed.length)} of ${String(expected)} episodes`
      : `a "${first.folder}" folder of videos`,
    paths: dubbed.map(({ path }) => path),
  };
}

/** "Dual Audio" in a file or folder name. It can name the languages, as in "Dual Audio [Eng-Jpn]". */
function dualAudioHint(files: readonly FileEntry[]): Hint | undefined {
  const file = files.find((entry) => dualAudio.test(entry.path));
  if (!file) return undefined;
  const named = readLanguageList(file.path.replaceAll('/', ' '));
  if (named.length > 1) {
    return {
      audio: named,
      confidence: fileConfidence.dualAudioNamed,
      reason: `dual audio in a file name, naming ${named.join(', ')}`,
      paths: [file.path],
    };
  }
  // Dual audio mostly means English beside the original, which the stage may not look up.
  const audio = named.length ? named : english;
  return {
    audio,
    confidence: fileConfidence.dualAudio,
    reason: 'dual audio in a file name, the other language unnamed',
    paths: [file.path],
  };
}

function subtitleFiles(files: readonly FileEntry[]): {
  languages: LanguageCode[];
  paths: string[];
} {
  const named = files.flatMap((file) => {
    if (!subtitleExtensions.has(extension(file.path))) return [];
    const languages = readLanguageList(fileName(file.path).replace(/\.[^.]+$/, ' '));
    const inFolder = languages.length ? languages : readLanguageList(folders(file.path).join(' '));
    return inFolder.length ? [{ path: file.path, languages: inFolder }] : [];
  });
  return {
    languages: toCodes(named.flatMap(({ languages }) => languages)),
    paths: named.map(({ path }) => path),
  };
}

function countReason(videos: number, expected?: number): string[] {
  if (expected === undefined || videos === 0) return [];
  if (videos === expected * 2) {
    return [
      `${String(videos)} videos for ${String(expected)} episodes, perhaps two versions of each`,
    ];
  }
  return [`${String(videos)} videos for ${String(expected)} episodes`];
}
