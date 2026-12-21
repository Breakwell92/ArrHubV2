import type {
  LanguageMatch,
  LanguageSignal,
  LanguageStage,
  LanguageVerdict,
  PickedBy,
} from '@arrhub/contracts';

/** What a release's audio comes to, for the user who wants English. */
export type VerdictKind = 'english' | 'dual' | 'subtitles' | 'original' | 'unsure';

/**
 * Below this a verdict is unsure, as the language engine's own `defaultConfidenceThreshold`. The
 * screens don't load the language settings, so a different setting moves only the server's policy.
 */
export const defaultThreshold = 0.8;

const isEnglish = (code: string) => code === 'en' || code.startsWith('en-');

export const verdictKind = (
  verdict: Pick<LanguageVerdict, 'audioLanguages' | 'subtitleLanguages' | 'confidence'>,
  threshold = defaultThreshold,
): VerdictKind => {
  const audio = verdict.audioLanguages;
  if (verdict.confidence < threshold || audio.length === 0) return 'unsure';
  if (audio.some(isEnglish)) return audio.every(isEnglish) ? 'english' : 'dual';
  return verdict.subtitleLanguages.some(isEnglish) ? 'subtitles' : 'original';
};

export const kindLabels: Record<VerdictKind, { label: string; short: string }> = {
  english: { label: 'English audio', short: 'English' },
  dual: { label: 'Dual audio', short: 'Dual' },
  subtitles: { label: 'Subtitles only', short: 'Subs only' },
  original: { label: 'Original only', short: 'Original' },
  unsure: { label: 'Unsure', short: 'Unsure' },
};

/** How the languages meet the title's preference, in words. */
export const matchLabels: Record<LanguageMatch, string> = {
  match: 'What you want',
  fallback: 'Your fallback',
  no_match: 'Not what you want',
};

/** The five stages in the order the engine runs them, named as the user knows them. */
export const stages: { stage: LanguageStage; label: string; about: string }[] = [
  { stage: 'release_name', label: 'Name tokens', about: 'What the release name says' },
  { stage: 'indexer_metadata', label: 'Details page', about: "The indexer's details page" },
  { stage: 'file_list', label: 'File list', about: "The torrent's files, before the download" },
  { stage: 'ai_judge', label: 'AI verdict', about: 'The AI model, when the others were unsure' },
  {
    stage: 'downloaded_file_check',
    label: 'Post-download check',
    about: 'The tracks of the downloaded file',
  },
];

export const stageLabel = (stage: LanguageStage): string =>
  stages.find((one) => one.stage === stage)?.label ?? stage;

/** Why V2 picked a release, for the release it picked. */
export interface PickReason {
  reason: string;
  pickedBy?: PickedBy | undefined;
}

export const pickedByLabels: Record<PickedBy, string> = {
  ai: 'Picked by the AI model',
  rules: 'Picked by the rules',
  user: 'Picked by you',
};

/** Such as 94%. */
export const formatConfidence = (confidence: number): string =>
  `${String(Math.round(confidence * 100))}%`;

const names = new Intl.DisplayNames(['en'], { type: 'language' });

/** Such as Japanese, or the code itself for one the browser doesn't know. */
export const languageName = (code: string): string => {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
};

const listOf = (codes: readonly string[]) => {
  const words = codes.map(languageName);
  return words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;
};

/** The languages in words, such as "English and Japanese audio, English subtitles". */
export const describeLanguages = ({
  audioLanguages,
  subtitleLanguages,
}: Pick<LanguageSignal, 'audioLanguages' | 'subtitleLanguages'>): string => {
  const audio = audioLanguages.length > 0 ? `${listOf(audioLanguages)} audio` : 'Audio unknown';
  const subtitles =
    subtitleLanguages.length > 0 ? `${listOf(subtitleLanguages)} subtitles` : 'no subtitles found';
  return `${audio}, ${subtitles}`;
};

/** Everything the badge says, for a screen reader or a tooltip. */
export const describeVerdict = (
  verdict: LanguageVerdict,
  match?: LanguageMatch,
  threshold = defaultThreshold,
): string => {
  const kind = verdictKind(verdict, threshold);
  const parts = [
    `${kindLabels[kind].label}, ${formatConfidence(verdict.confidence)} sure`,
    describeLanguages(verdict),
    match && matchLabels[match],
  ];
  return parts.filter(Boolean).join('. ');
};

/** The signals of each stage in the engine's order, and whether that stage decided. */
export const stageSignals = (verdict: LanguageVerdict) =>
  stages.map(({ stage, label, about }) => ({
    stage,
    label,
    about,
    decided: stage === verdict.decidingStage,
    signals: verdict.signals.filter((signal) => signal.stage === stage),
  }));
