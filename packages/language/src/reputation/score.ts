import type { Reputation } from '@arrhub/contracts';

/**
 * The score's arithmetic, kept apart so it can be read in one place.
 *
 * Fading: each stored count is multiplied by 0.5^(age / half-life), where age is the time since the
 * entry last changed. The fade is applied when an outcome is added (the stored counts fade, then
 * the new outcome counts 1) and again when the score is read, so an entry nobody touches still
 * fades. With a half-life of 90 days, a mistake from a year ago weighs about a sixteenth of one from
 * today.
 *
 * Trust: the share of right claims, with a prior of `priorOutcomes` imaginary outcomes, half right
 * and half wrong: trust = (correct + prior / 2) / (correct + wrong + prior). It starts at 0.5, which
 * is neutral, and needs several real outcomes to move far. One wrong claim gives 0.4, three give
 * 0.29, ten give 0.14. Ten right give 0.86.
 */
export const defaultHalfLifeDays = 90;
export const priorOutcomes = 4;

const dayMs = 24 * 60 * 60 * 1000;

export type Counts = Pick<Reputation, 'correct' | 'wrong'>;

/** How much of a count is left after `from` has aged to `to`. 1 when `to` is not later. */
export const fadeFactor = (from: Date | string, to: Date, halfLifeDays = defaultHalfLifeDays) => {
  const ageMs = Math.max(0, to.getTime() - new Date(from).getTime());
  return 0.5 ** (ageMs / dayMs / halfLifeDays);
};

/** The entry's counts as they stand at `now`. */
export const faded = (
  entry: Reputation,
  now: Date,
  halfLifeDays = defaultHalfLifeDays,
): Reputation => {
  const factor = fadeFactor(entry.updatedAt, now, halfLifeDays);
  return { ...entry, correct: entry.correct * factor, wrong: entry.wrong * factor };
};

/**
 * Fades what is stored to `now` and adds one outcome. Starts from nothing when there is no entry.
 */
export const addOutcome = (
  entry: Pick<Reputation, 'kind' | 'key' | 'claim'> & Partial<Reputation>,
  correct: boolean,
  now: Date,
  halfLifeDays = defaultHalfLifeDays,
): Reputation => {
  const factor = entry.updatedAt === undefined ? 1 : fadeFactor(entry.updatedAt, now, halfLifeDays);
  return {
    kind: entry.kind,
    key: entry.key,
    claim: entry.claim,
    correct: (entry.correct ?? 0) * factor + (correct ? 1 : 0),
    wrong: (entry.wrong ?? 0) * factor + (correct ? 0 : 1),
    updatedAt: now.toISOString(),
  };
};

/** The share of claims that proved right, 0 to 1, pulled toward 0.5 while there are few. */
export const trustOf = ({ correct, wrong }: Counts) =>
  (correct + priorOutcomes / 2) / (correct + wrong + priorOutcomes);
