import { aiPrompt } from '@arrhub/ai';
import { LanguageSignalSchema } from '@arrhub/contracts';
import type {
  AiClient,
  CallOptions,
  LanguageCode,
  LanguageSignal,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
} from '@arrhub/contracts';
import { readLanguageList, toCodes } from '../details/language-names.js';
import { AnswerSchema, promptVersion, systemPrompt, taskFor, type Answer } from './prompt.js';

export interface AiJudgeStageOptions {
  ai: AiClient;
  now?: () => Date;
}

/** The judge is an authority in the merge, so it never claims to be as sure as the file check. */
const maxConfidence = 0.9;
const maxFiles = 40;
const maxDescriptionLength = 1500;
const maxReasonLength = 200;

/**
 * The prompt for one release. Built only from what the release, the indexer and the files say, and
 * the user's preference. Never the context's title or anything earlier stages said: those can come
 * from TMDB, whose terms forbid AI use. The title's source isn't known, so no title is sent at all.
 */
export function judgePrompt(release: LanguageStageRelease, context: LanguageStageContext): string {
  const files = context.findings.files ?? [];
  const shown = files.slice(0, maxFiles).map(({ path, sizeBytes }) => ({ name: path, sizeBytes }));
  const description = context.findings.description?.trim().slice(0, maxDescriptionLength);
  const sections = [
    aiPrompt({
      task: taskFor(context.preference),
      releaseNames: [release.releaseName],
      files: shown,
      ...(description && { description }),
    }),
  ];
  const tokens = release.parsed.languageTokens;
  if (tokens.length > 0) sections.push(`Language words in the name: ${tokens.join(', ')}`);
  if (files.length > maxFiles) {
    sections.push(`The list leaves out ${String(files.length - maxFiles)} more files.`);
  }
  return sections.join('\n\n');
}

/** Codes from the model's answer, tidied: "eng", "English" and "en-GB" all become "en". */
function readCodes(values: readonly string[]): LanguageCode[] {
  const found = values.flatMap((value) => {
    const code = /^([a-z]{2})(?:[-_][a-z0-9]{2,8})?$/i.exec(value.trim())?.[1];
    return code ? [code.toLowerCase()] : readLanguageList(value);
  });
  return toCodes(found);
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, maxReasonLength);

/**
 * Stage 4: asks the AI when the cheaper stages are unsure or disagree. The pipeline decides when
 * that is, and caches the verdict with the release, so the model is asked once per release. It uses
 * the client's fallback. With no model in reach it says nothing.
 */
export class AiJudgeStage implements LanguageStagePlugin {
  readonly id = 'ai_judge' as const;
  readonly costTier = 3;
  readonly #ai: AiClient;
  readonly #now: () => Date;

  constructor(options: AiJudgeStageOptions) {
    this.#ai = options.ai;
    this.#now = options.now ?? (() => new Date());
  }

  async evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
    options?: CallOptions,
  ): Promise<LanguageStageResult | undefined> {
    const answer = await this.#ai.complete(
      { system: systemPrompt, prompt: judgePrompt(release, context), schema: AnswerSchema },
      options,
    );
    if (!answer.reachable) return undefined;
    const signal = this.#signal(answer.value, answer.model);
    return signal && { signal };
  }

  #signal(answer: Answer, model: string): LanguageSignal | undefined {
    const audio = readCodes(answer.audio);
    const subtitles = readCodes(answer.subtitles);
    if (audio.length === 0 && subtitles.length === 0) return undefined;
    const reason = oneLine(answer.reason);
    return LanguageSignalSchema.parse({
      stage: this.id,
      audioLanguages: audio,
      subtitleLanguages: subtitles,
      confidence: Math.min(answer.confidence, maxConfidence),
      reasons: [`AI judge (${promptVersion}, ${model})${reason ? `: ${reason}` : ''}`],
      checkedAt: this.#now().toISOString(),
    });
  }
}
