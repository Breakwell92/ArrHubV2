import { aiPrompt } from '@arrhub/ai';
import type {
  GamePlatform,
  LanguagePreference,
  LanguageStageContext,
  LanguageStageRelease,
} from '@arrhub/contracts';

/**
 * Change the version whenever the games system prompt, task or facts change. Kept apart from the
 * video prompt's, so a change here doesn't make the video verdicts look stale, nor the other way.
 */
export const gamePromptVersion = 'ai-judge-games-v1';

// Short, so small local models follow it. The answer has the same shape as the video judge's.
export const gameSystemPrompt = `You judge which languages a video game release has, from its name, the facts read from its name, its files and the tracker's description. Use only the facts given.
- Give languages as two-letter ISO 639-1 codes, such as en, ja, fr. Put every language the game has, spoken or written, under "audio". Put a language under "subtitles" only when the facts say it is subtitles alone.
- A list such as (En,Fr,De) names every language. "MULTi5" means five languages, which usually include English.
- USA and EUR releases almost always have English. A JPN release is often Japanese only, unless the name, files or description show English too. ASIA, CHN and KOR releases vary.
- Scene names add a language word, such as GERMAN, only when the release isn't in English.
- Language files or folders, such as english.pak or Japanese/, show a language.
- If the facts don't say, leave the list empty and give a low confidence.
Answer with JSON only: {"audio": [...], "subtitles": [...], "confidence": 0 to 1, "reason": "one short line"}.`;

const wants: Record<LanguagePreference, string> = {
  english_required: 'The user needs the game in English, so say clearly whether English is there.',
  english_preferred:
    'The user prefers the game in English, so say clearly whether English is there.',
  original_preferred: 'The user prefers the game in its original language.',
  any: 'The user takes the game in any language.',
};

/** What the model is asked, before the facts. Written here, never taken from data. */
export const gameTaskFor = (preference: LanguagePreference): string =>
  `Which languages does this game release have? ${wants[preference]}`;

const platformNames: Partial<Record<GamePlatform, string>> = {
  windows: 'Windows PC',
  macos: 'macOS',
  switch: 'Nintendo Switch',
  switch_2: 'Nintendo Switch 2',
  ps1: 'PlayStation',
  ps_vita: 'PlayStation Vita',
};

const maxFiles = 40;
const maxDescriptionLength = 1500;

/**
 * The prompt for one game release. Built only from the release name, what the parser read from it,
 * the indexer's description, the file list and the user's preference. Never the title in the
 * context, nor anything about the game from IGDB or TMDB: summaries, covers, platforms or release
 * dates from a metadata provider never reach a model. The platform and regions here are those the
 * name itself gives.
 */
export function gameJudgePrompt(
  release: LanguageStageRelease,
  context: LanguageStageContext,
): string {
  const files = context.findings.files ?? [];
  const shown = files.slice(0, maxFiles).map(({ path, sizeBytes }) => ({ name: path, sizeBytes }));
  const description = context.findings.description?.trim().slice(0, maxDescriptionLength);
  const sections = [
    aiPrompt({
      task: gameTaskFor(context.preference),
      releaseNames: [release.releaseName],
      files: shown,
      ...(description && { description }),
    }),
  ];
  const facts = nameFacts(release);
  if (facts.length > 0)
    sections.push(`Read from the name:\n${facts.map((fact) => `- ${fact}`).join('\n')}`);
  if (files.length > maxFiles) {
    sections.push(`The list leaves out ${String(files.length - maxFiles)} more files.`);
  }
  return sections.join('\n\n');
}

/** What the parser read from the name, in words. */
function nameFacts(release: LanguageStageRelease): string[] {
  const { parsed } = release;
  const game = parsed.game;
  const facts: string[] = [];
  if (parsed.platform !== undefined) {
    facts.push(
      `Platform: ${platformNames[parsed.platform] ?? parsed.platform.replaceAll('_', ' ')}`,
    );
  }
  if (game && game.regions.length > 0) {
    facts.push(`Regions: ${game.regions.map((region) => region.replaceAll('_', ' ')).join(', ')}`);
  }
  if (parsed.languageTokens.length > 0) {
    facts.push(`Language words: ${parsed.languageTokens.join(', ')}`);
  }
  if (parsed.releaseGroup !== undefined) facts.push(`Group: ${parsed.releaseGroup}`);
  if (game?.update) facts.push('An update only, not the game');
  if (game?.dlc) facts.push('Downloadable content only, not the game');
  return facts;
}
