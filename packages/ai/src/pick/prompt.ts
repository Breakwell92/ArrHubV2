import { z } from 'zod';

/**
 * Change the version whenever a system prompt, a task or an answer schema here changes. It goes in
 * the log line of each pick, so a reason can be traced to the prompt that wrote it.
 */
export const promptVersion = 'ai-pick-v1';

/** What each key of a shortlist entry means. Short keys keep the prompt small. */
const keys =
  'Keys: n is its number, name the release name, quality the quality, sizeGb its size in GB, ' +
  'limitGb the most the user allows for that quality, seeders the seeders, ageDays the days since ' +
  'it was posted, group the release group, audio and subs the language codes found, langSure how ' +
  'sure the language check is from 0 to 1, score the rule score out of 100. A missing key is ' +
  'unknown.';

// Short, so small local models follow it.
export const pickSystemPrompt = `You choose which video release to download from a shortlist. Every release on it meets the user's rules, so pick the best value. Use only the facts given.
- Weigh quality against size: a far bigger file for a small gain in quality is a poor trade.
- More seeders download faster and more surely. A very old release with few seeders may stall.
- Audio the language check is sure of beats audio it is unsure of.
- The rule score is a guide, not the answer. Follow the user's taste when one is given.
${keys}
Answer with JSON only: {"choice": the n of the release, "reason": "one line under 150 characters"}.
The reason names the facts that decided it and what was passed over, such as: "1080p WEB, 4.2 GB, 140 seeders, English dub confirmed; the 2160p copy is 38 GB for little gain".`;

export const compareSystemPrompt = `Two video releases each fall just short of the user's rules, so the user must choose. Compare them in one line, so the choice is quick. Use only the facts given.
- "short" says how each falls short: over_size is over the size limit, lower_quality is one quality below what the user allows.
${keys}
Answer with JSON only: {"comparison": "one line under 200 characters"}, such as: "The 1080p copy is 1.2 GB over the 8 GB limit with 300 seeders; the 720p one fits the limit but looks worse".`;

/** The model's pick: the number of an entry, counted from 1, and why. */
export const pickAnswerSchema = (count: number) =>
  z.object({
    choice: z.number().int().min(1).max(count),
    reason: z.string(),
  });
export type PickAnswer = z.infer<ReturnType<typeof pickAnswerSchema>>;

export const CompareAnswerSchema = z.object({ comparison: z.string() });
export type CompareAnswer = z.infer<typeof CompareAnswerSchema>;
