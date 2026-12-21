import type { Reputation } from '@arrhub/contracts';
import type { GroupHabits } from '../stages/name/groups.js';
import { readNameClaim } from '../stages/name/name-stage.js';
import type { PostCheckOutcome } from '../stages/postcheck/check.js';
import { baseLanguage } from '../verdict/languages.js';

/** One count to add: who made the claim, which claim, and whether the file bore it out. */
export interface ClaimResult {
  kind: Reputation['kind'];
  key: string;
  /** Stage 1's basis, such as "dual_audio", so the counts are kept per kind of claim. */
  claim: string;
  correct: boolean;
}

/**
 * What a stage 5 outcome says about the release group and the indexer.
 *
 * The claim is what stage 1 reads from the release's name, or the group's habit when the name says
 * nothing. It was right when the downloaded file holds every audio language it claimed. The title's
 * language preference plays no part: a true "Dual-Audio" label is right even when the person wanted
 * something else. Nothing is counted when the name claimed no audio, or the file check found none.
 *
 * A group's habit is the group's record alone, so the indexer is not counted for it.
 */
export function claimResults(outcome: PostCheckOutcome, groups: GroupHabits): ClaimResult[] {
  const reading = readNameClaim(outcome.release, outcome.title, groups);
  if (!reading || reading.audio.length === 0) return [];
  const fileSignal = outcome.found.signals.findLast(
    ({ stage }) => stage === 'downloaded_file_check',
  );
  const found = new Set(
    (fileSignal ?? outcome.found).audioLanguages.map((code) => baseLanguage(code)),
  );
  if (found.size === 0) return [];
  const correct = reading.audio.every((code) => found.has(baseLanguage(code)));
  const claim = reading.basis;
  const group = outcome.release.parsed.releaseGroup;
  return [
    ...(group === undefined
      ? []
      : [{ kind: 'release_group' as const, key: group, claim, correct }]),
    ...(claim === 'group_habit'
      ? []
      : [{ kind: 'indexer' as const, key: outcome.release.indexerId, claim, correct }]),
  ];
}
