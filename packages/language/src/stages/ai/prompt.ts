import type { LanguagePreference } from '@arrhub/contracts';
import { z } from 'zod';

/**
 * Change the version whenever the system prompt, the task or the answer schema changes. It goes in
 * the signal's reasons, so a cached verdict says which prompt made it.
 */
export const promptVersion = 'ai-judge-v1';

// Short, so small local models follow it.
export const systemPrompt = `You judge which audio and subtitle languages a video release has, from its name, its files and the tracker's description. Use only the facts given.
- Give languages as two-letter ISO 639-1 codes, such as en, ja, fr.
- "Dual Audio" means two audio languages, usually the original and English. "Multi" means several.
- "Dubbed" or "Dub" names the dub's language. "RAW" means the original audio only, with no subtitles.
- "Subs", "Subbed", "VOSTFR" and "English-translated" mean subtitles, not audio.
- A separate audio file, such as .mka, adds an audio track. A separate .srt or .ass file adds subtitles.
- If the facts don't say, leave the list empty and give a low confidence.
Answer with JSON only: {"audio": [...], "subtitles": [...], "confidence": 0 to 1, "reason": "one short line"}.`;

const wants: Record<LanguagePreference, string> = {
  english_required: 'The user needs English audio, so say clearly whether there is any.',
  english_preferred: 'The user prefers English audio, so say clearly whether there is any.',
  original_preferred: 'The user prefers the original language audio.',
  any: 'The user takes any audio language.',
};

/** What the model is asked, before the facts. Written here, never taken from data. */
export const taskFor = (preference: LanguagePreference): string =>
  `Which audio and subtitle languages does this release have? ${wants[preference]}`;

/** The model's answer. Codes are checked and tidied after, so a sloppy one still counts. */
export const AnswerSchema = z.object({
  audio: z.array(z.string()),
  subtitles: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
});
export type Answer = z.infer<typeof AnswerSchema>;
