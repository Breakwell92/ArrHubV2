import type {
  LanguageCode,
  LanguageSignal,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
  Reputation,
} from '@arrhub/contracts';
import { baseLanguage } from '../../verdict/languages.js';
import { GameReleaseNameStage } from '../games/game-name-stage.js';
import { readGameName, type GameNameBasis } from '../games/read-game-name.js';
import { readClaims, type NameClaim } from './claims.js';
import { loadGroupHabits, type GroupHabit, type GroupHabits } from './groups.js';

/**
 * How far a release group's or indexer's past claims can be trusted. The server gives the stage a
 * `LanguageReputation`; without one it uses `neutralReputation`, which knows nothing. The static
 * habits in `data/groups.json` apply either way.
 */
export interface ReputationPrior {
  /** The share of this group's or indexer's past claims that proved right, 0 to 1. */
  trust(kind: Reputation['kind'], key: string, claim: string): number | undefined;
}

export const neutralReputation: ReputationPrior = { trust: () => undefined };

export interface NameStageOptions {
  /** Defaults to `data/groups.json`. */
  groups?: GroupHabits;
  reputation?: ReputationPrior;
  now?: () => Date;
}

/** What the signal rests on. Also the claim that reputation is kept for. */
export type NameBasis = NameClaim | 'named_audio' | 'russian_title' | 'group_habit';

interface Reading {
  audio: string[];
  confidence: number;
  basis: NameBasis;
  reason: string;
}

/** Subtitles alone say nothing about audio, so they never settle the verdict. */
const subtitlesOnlyConfidence = 0.4;
const highest = 0.95;
const cyrillic = /\p{Script=Cyrillic}/u;

/**
 * Stage 1: reads the language words in a release name, which the parser has already picked out, and
 * the release group's usual habits. Rule based and free, so it runs first. It never calls a model.
 */
export class ReleaseNameStage implements LanguageStagePlugin {
  readonly id = 'release_name' as const;
  readonly costTier = 0;
  readonly #groups: GroupHabits;
  readonly #reputation: ReputationPrior;
  readonly #now: () => Date;
  /** Game releases follow their own habits: regions, MULTi and scene rules. */
  readonly #games: GameReleaseNameStage;

  constructor(options: NameStageOptions = {}) {
    this.#groups = options.groups ?? loadGroupHabits();
    this.#reputation = options.reputation ?? neutralReputation;
    this.#now = options.now ?? (() => new Date());
    this.#games = new GameReleaseNameStage({ reputation: this.#reputation, now: this.#now });
  }

  evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
  ): Promise<LanguageStageResult | undefined> {
    if (context.title.mediaType === 'game') return this.#games.evaluate(release);
    return Promise.resolve(this.#evaluate(release, context));
  }

  #evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
  ): LanguageStageResult | undefined {
    const { parsed } = release;
    const tokens = parsed.languageTokens;
    const habit = this.#groups.find(parsed.releaseGroup);
    const subtitles = unique([...parsed.subtitleLanguages, ...(habit?.subtitles ?? [])]);
    const reading = readRelease(release, context.title, this.#groups);

    if (!reading && subtitles.length === 0) return undefined;
    const confidence = reading
      ? this.#weigh(reading.confidence, reading.basis, release)
      : subtitlesOnlyConfidence;
    const signal: LanguageSignal = {
      stage: this.id,
      audioLanguages: (reading?.audio ?? []) as LanguageCode[],
      // A dub-only claim leaves the subtitles unknown, not none.
      subtitleLanguages: subtitles as LanguageCode[],
      confidence: round(confidence),
      reasons: [reading?.reason ?? 'the name names subtitles only'],
      ...(tokens.length > 0 && { evidence: tokens.join(', ') }),
      checkedAt: this.#now().toISOString(),
    };
    return { signal };
  }

  /** Moves the confidence toward what the group's and indexer's record says, when there is one. */
  #weigh(confidence: number, basis: NameBasis, release: LanguageStageRelease): number {
    const group = release.parsed.releaseGroup;
    const trusts = [
      group === undefined ? undefined : this.#reputation.trust('release_group', group, basis),
      this.#reputation.trust('indexer', release.indexerId, basis),
    ].filter((trust) => trust !== undefined);
    if (trusts.length === 0) return confidence;
    const trust = trusts.reduce((sum, value) => sum + value, 0) / trusts.length;
    // Neutral at 0.5. Full trust raises it by 40%, none lowers it by 40%.
    return Math.min(highest, Math.max(0.05, confidence * (0.6 + 0.8 * trust)));
  }
}

type NameTitle = Pick<LanguageStageContext['title'], 'mediaType' | 'originalLanguage'>;

/** The audio stage 1 reads from a release, and what that claim rests on. */
export interface NameClaimReading {
  audio: string[];
  basis: NameBasis | GameNameBasis;
}

/**
 * The audio claim stage 1 reads from a release's name and its group's habits, without the
 * confidence. Reputation uses it to know which claim a downloaded file proved right or wrong.
 */
export function readNameClaim(
  release: Pick<LanguageStageRelease, 'releaseName' | 'parsed'>,
  title: NameTitle,
  groups: GroupHabits = loadGroupHabits(),
): NameClaimReading | undefined {
  const reading =
    title.mediaType === 'game' ? readGameName(release) : readRelease(release, title, groups);
  return reading && { audio: reading.audio, basis: reading.basis };
}

/** The name's reading, backed or filled in by the group's habit. */
function readRelease(
  release: Pick<LanguageStageRelease, 'releaseName' | 'parsed'>,
  title: NameTitle,
  groups: GroupHabits,
): Reading | undefined {
  const habit = groups.find(release.parsed.releaseGroup);
  const original = originalLanguage(title);
  const reading = readName(release, title, original);
  const fromHabit = habit && readHabit(habit, original);
  if (!reading) return fromHabit;
  if (fromHabit && sameSet(reading.audio, fromHabit.audio)) {
    reading.confidence = Math.min(0.9, reading.confidence + 0.05);
    reading.reason += `, as ${habit.name} usually releases`;
  }
  return reading;
}

/** What the words of the name say about audio. Undefined when they say nothing about it. */
function readName(
  release: Pick<LanguageStageRelease, 'releaseName' | 'parsed'>,
  title: NameTitle,
  original: string | undefined,
): Reading | undefined {
  const { parsed } = release;
  const claims = readClaims(parsed.languageTokens);
  const anime = title.mediaType === 'anime';
  const named = unique(parsed.audioLanguages);
  const dual = claims.has('dual_audio');
  const multi = claims.has('multi_audio');

  if (named.length > 0) {
    const audio = [...named];
    if (dual && audio.length === 1) {
      // Dual audio with one language named: the other is the original, or English beside it.
      const other = audio[0] === original ? 'en' : original;
      if (other !== undefined && !audio.includes(other)) audio.push(other);
      return { audio, confidence: 0.75, basis: 'dual_audio', reason: 'dual audio, one named' };
    }
    if (multi) {
      if (original !== undefined && !has(audio, original)) audio.push(original);
      return {
        audio,
        confidence: 0.6,
        basis: 'multi_audio',
        reason: 'multi audio: the named languages, maybe more',
      };
    }
    const sure = dual || claims.has('dubbed') || claims.has('original_audio') || audio.length > 1;
    return {
      audio,
      confidence: dual ? 0.85 : sure ? 0.8 : 0.75,
      basis: 'named_audio',
      reason: `the name says ${audio.join(', ')} audio`,
    };
  }

  // RuTor and similar sites name releases in Russian, and carry a Russian track beside the original.
  if (cyrillic.test(release.releaseName)) {
    const audio = original === undefined || original === 'ru' ? ['ru'] : ['ru', original];
    const dubbed = claims.has('dubbed');
    return {
      audio,
      confidence: dubbed ? 0.6 : 0.5,
      basis: 'russian_title',
      reason: dubbed
        ? 'a Russian-titled release with a translation track'
        : 'a Russian-titled release',
    };
  }

  if (original === undefined) return undefined;
  if (dual) {
    if (original === 'en') {
      return {
        audio: ['en'],
        confidence: 0.45,
        basis: 'dual_audio',
        reason: 'dual audio, the second language unnamed',
      };
    }
    return {
      audio: [original, 'en'],
      confidence: anime ? 0.7 : 0.6,
      basis: 'dual_audio',
      reason: 'dual audio: usually the original and English',
    };
  }
  if (multi) {
    if (!anime) return undefined;
    return {
      audio: unique([original, 'en']),
      confidence: 0.5,
      basis: 'multi_audio',
      reason: 'multi audio: usually the original, English and more',
    };
  }
  if (claims.has('dubbed')) {
    // On English-language anime sites an unnamed dub is English.
    if (!anime || original === 'en') return undefined;
    return { audio: ['en'], confidence: 0.6, basis: 'dubbed', reason: 'dubbed, language unnamed' };
  }
  if (claims.has('original_audio')) {
    return {
      audio: [original],
      confidence: 0.75,
      basis: 'original_audio',
      reason: 'the name says original audio',
    };
  }
  return undefined;
}

function readHabit(habit: GroupHabit, original: string | undefined): Reading | undefined {
  const audio =
    habit.audio === 'en'
      ? ['en']
      : original === undefined
        ? undefined
        : habit.audio === 'original'
          ? [original]
          : unique([original, 'en']);
  if (!audio) return undefined;
  return {
    audio,
    confidence: habit.confidence,
    basis: 'group_habit',
    reason: `${habit.name} usually releases ${habit.audio} audio`,
  };
}

/** Anime is Japanese unless the title says otherwise. */
function originalLanguage(title: NameTitle): string | undefined {
  const code = title.originalLanguage;
  if (code !== undefined) return baseLanguage(code);
  return title.mediaType === 'anime' ? 'ja' : undefined;
}

const has = (codes: readonly string[], wanted: string) =>
  codes.some((code) => baseLanguage(code) === baseLanguage(wanted));

const unique = (codes: readonly string[]) => [...new Set(codes)];

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((code) => has(b, code));

const round = (value: number) => Math.round(value * 100) / 100;
