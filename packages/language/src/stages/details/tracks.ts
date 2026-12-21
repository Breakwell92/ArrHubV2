import type { LanguageCode } from '@arrhub/contracts';
import { readLanguageList, toCodes } from './language-names.js';

/** Where the audio languages came from, most trusted first. */
export type AudioSource = 'mediainfo' | 'audio_label' | 'language_label';

export interface Tracks {
  audio: LanguageCode[];
  subtitles: LanguageCode[];
  /** Absent when no audio language was found. */
  audioSource?: AudioSource;
  /** The lines the languages came from. */
  evidence: string[];
}

// A MediaInfo section starts with a line such as "Audio #2" and ends at a blank line.
const sectionHeader = /^(general|video|audio|text|menu|chapters?|image|other)(?:\s*#\s*\d+)?$/i;
const mediaInfoLanguage = /^language\s*:\s*(.+)$/i;

const audioLabels = 'audios?|audio tracks?|audio languages?|dubs?|sound|аудио|звук|аудиодорожк[аи]';
const subtitleLabels =
  'subtitles?|subs|softsubs|hardsubs|subtitle tracks?|subtitle languages?|субтитры';
const languageLabels = 'languages?|язык';
// "Audio: …", "Audio #2: …", "| Audio | … |" or "Audio - …", after any markdown.
const labelled = new RegExp(
  `^(${audioLabels}|${subtitleLabels}|${languageLabels})(?:\\s*(?:#|№|track)?\\s*\\d+)?\\s*(?::|：|\\||\\s-\\s)\\s*(.+)$`,
  'iu',
);

/** The audio and subtitle languages a description lists, from labelled lines or a MediaInfo dump. */
export function readTracks(text: string): Tracks {
  const found: Record<AudioSource | 'subtitles', string[]> = {
    mediainfo: [],
    audio_label: [],
    language_label: [],
    subtitles: [],
  };
  const evidence: string[] = [];
  let section: string | undefined;

  for (const raw of text.split('\n')) {
    const line = raw
      .replace(/^[\s>*_#|`~•·-]+/, '')
      .replace(/[\s*_|`]+$/, '')
      .replace(/\*\*|__/g, '');
    if (!line) {
      section = undefined;
      continue;
    }
    const header = sectionHeader.exec(line);
    if (header) {
      section = header[1]?.toLowerCase();
      continue;
    }
    if (section) {
      const language = mediaInfoLanguage.exec(line)?.[1];
      const target =
        section === 'audio' ? 'mediainfo' : section === 'text' ? 'subtitles' : undefined;
      if (language && target) {
        const codes = readLanguageList(language);
        found[target].push(...codes);
        if (codes.length) evidence.push(`${section === 'audio' ? 'Audio' : 'Text'} ${line}`);
      }
      continue;
    }
    const match = labelled.exec(line);
    if (!match?.[1] || !match[2]) continue;
    const codes = readLanguageList(match[2]);
    if (!codes.length) continue;
    found[kindOf(match[1])].push(...codes);
    evidence.push(line);
  }

  const audioSource = (['mediainfo', 'audio_label', 'language_label'] as const).find(
    (source) => found[source].length > 0,
  );
  return {
    audio: audioSource ? toCodes(found[audioSource]) : [],
    subtitles: toCodes(found.subtitles),
    ...(audioSource && { audioSource }),
    evidence: [...new Set(evidence)].slice(0, 12),
  };
}

function kindOf(label: string): AudioSource | 'subtitles' {
  const lower = label.toLowerCase();
  if (new RegExp(`^(?:${subtitleLabels})$`, 'iu').test(lower)) return 'subtitles';
  if (new RegExp(`^(?:${languageLabels})$`, 'iu').test(lower)) return 'language_label';
  return 'audio_label';
}
