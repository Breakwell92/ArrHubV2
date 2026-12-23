// Written for ArrHub: what a game release's name says about its languages.
import type { GamePlatform, GameRegion, LanguageStageRelease } from '@arrhub/contracts';
import { findGameGroup, type GameGroupHabit } from './groups.js';

/**
 * What the reading rests on. It is also the claim that reputation is kept for, so a group's record
 * on region words is kept apart from its record on MULTi.
 */
export type GameNameBasis =
  'language_list' | 'named_audio' | 'multi_audio' | 'region' | 'group_habit' | 'russian_title';

/** For games, "audio" is the game's languages, spoken or written, as the parser gives them. */
export interface GameReading {
  audio: string[];
  confidence: number;
  basis: GameNameBasis;
  reason: string;
}

type GameRelease = Pick<LanguageStageRelease, 'releaseName' | 'parsed'>;

/** Regions whose releases are often in their own language only. */
const asianRegions = new Set<GameRegion>(['japan', 'china', 'korea', 'asia']);

interface RegionHabit {
  audio: string[];
  confidence: number;
  label: string;
}

// What a release for one region is usually in. Asia covers several languages, so it says nothing.
const regionHabits: Partial<Record<GameRegion, RegionHabit>> = {
  north_america: { audio: ['en'], confidence: 0.85, label: 'North American' },
  australia: { audio: ['en'], confidence: 0.85, label: 'Australian' },
  new_zealand: { audio: ['en'], confidence: 0.85, label: 'New Zealand' },
  // A European release without a language list or MULTi is the English one, as No-Intro names it.
  europe: { audio: ['en'], confidence: 0.8, label: 'European' },
  worldwide: { audio: ['en'], confidence: 0.7, label: 'region free' },
  japan: { audio: ['ja'], confidence: 0.85, label: 'Japanese' },
  korea: { audio: ['ko'], confidence: 0.65, label: 'Korean' },
  china: { audio: ['zh'], confidence: 0.65, label: 'Chinese' },
  brazil: { audio: ['pt'], confidence: 0.7, label: 'Brazilian' },
};

// Japanese releases for these platforms often hold English as well, as the same image is sold across
// Asia. Older cartridge and disc games for Japan seldom do.
const sharedAsianImage = new Set<GamePlatform>([
  'windows',
  'android',
  'switch',
  'switch_2',
  'ps3',
  'ps4',
  'ps5',
  'ps_vita',
  'xbox_one',
  'xbox_series',
]);
const sharedJapanConfidence = 0.7;

// No-Intro names a European country's own release by the country, such as (Germany).
const countryLanguages: Readonly<Record<string, string>> = {
  germany: 'de',
  france: 'fr',
  spain: 'es',
  italy: 'it',
  netherlands: 'nl',
  sweden: 'sv',
  uk: 'en',
};

// No-Intro's list of languages, as the parser keeps it among the language tokens: "En,Fr,De".
const languageList = /^[A-Z][a-z](?:-[A-Z][a-z]+)?(?:,[A-Z][a-z](?:-[A-Z][a-z]+)?)+$/;
const multi = /^multi(\d{1,2})?$/i;
const cyrillic = /\p{Script=Cyrillic}/u;
const parenthesised = /\(([^()]+)\)/g;

/** The languages a game release's name and group say it has. Undefined when they say nothing. */
export function readGameName(release: GameRelease): GameReading | undefined {
  const habit = findGameGroup(release.parsed.releaseGroup);
  const reading = readName(release);
  const fromHabit = habit && readHabit(habit);
  if (!reading) return fromHabit;
  // A Russian repacker's Russian title: the habit knows the English beside it.
  if (fromHabit && reading.basis === 'russian_title' && fromHabit.audio.includes('ru')) {
    return fromHabit;
  }
  if (fromHabit && reading.basis !== 'language_list' && sameSet(reading.audio, fromHabit.audio)) {
    reading.confidence = Math.min(0.9, reading.confidence + 0.05);
    reading.reason += `, as ${habit.name} usually releases`;
  }
  return reading;
}

function readName(release: GameRelease): GameReading | undefined {
  const { parsed } = release;
  const tokens = parsed.languageTokens;
  const named: string[] = unique(parsed.audioLanguages);
  const listed = tokens.some((token) => languageList.test(token));
  const multiToken = tokens.find((token) => multi.test(token));
  const regions = parsed.game?.regions ?? [];
  const asianOnly = regions.length > 0 && regions.every((region) => asianRegions.has(region));

  if (listed && named.length > 0) {
    return {
      audio: named,
      confidence: 0.9,
      basis: 'language_list',
      reason: `the name lists the languages: ${named.join(', ')}`,
    };
  }
  if (named.length > 0) {
    if (multiToken !== undefined) {
      return {
        audio: named,
        confidence: 0.75,
        basis: 'multi_audio',
        reason: `${multiToken} with ${named.join(', ')} named, maybe more`,
      };
    }
    return {
      audio: named,
      confidence: named.includes('en') ? 0.85 : 0.8,
      basis: 'named_audio',
      // Scene names add a language word only for a release that isn't in English alone.
      reason: `the name says ${named.join(', ')}`,
    };
  }

  if (cyrillic.test(release.releaseName)) {
    return {
      audio: ['ru'],
      confidence: 0.55,
      basis: 'russian_title',
      reason: 'a Russian-titled release, maybe with English too',
    };
  }

  if (multiToken !== undefined) {
    const count = multi.exec(multiToken)?.[1];
    const several = count === undefined ? 'several languages' : `${count} languages`;
    if (asianOnly) {
      const own = unique(regions.flatMap((region) => regionHabits[region]?.audio ?? []));
      return {
        audio: unique([...own, 'en']),
        confidence: 0.6,
        basis: 'multi_audio',
        reason: `${multiToken} in an Asian release: ${several}, English often but not always`,
      };
    }
    return {
      audio: ['en'],
      confidence: 0.85,
      basis: 'multi_audio',
      reason: `${multiToken}: ${several}, which include English`,
    };
  }

  return readRegions(release, regions);
}

/** What the regions in the name, and No-Intro's country names, say. */
function readRegions(
  release: GameRelease,
  regions: readonly GameRegion[],
): GameReading | undefined {
  const countries = countryLanguagesIn(release.releaseName);
  if (countries.length > 0 && regions.every((region) => region === 'europe')) {
    return {
      audio: countries,
      confidence: 0.8,
      basis: 'region',
      reason: `a release for one country, in ${countries.join(', ')}`,
    };
  }

  const habits = regions.flatMap((region) => regionHabits[region] ?? []);
  if (habits.length === 0) return undefined;
  const english = habits.filter(({ audio }) => audio.includes('en'));
  if (english.length > 0) {
    // One image for an English-speaking region and an Asian one, such as (Japan, USA), is
    // English, or has a choice of languages.
    const mixed = english.length < habits.length;
    const best = Math.max(...english.map(({ confidence }) => confidence));
    return {
      audio: ['en'],
      confidence: mixed ? Math.min(best, 0.75) : best,
      basis: 'region',
      reason: `a ${english.map(({ label }) => label).join(' and ')} release${mixed ? ' shared with an Asian region' : ''}`,
    };
  }
  const platform = release.parsed.platform;
  const shared =
    regions.includes('japan') && platform !== undefined && sharedAsianImage.has(platform);
  const confidence = Math.min(...habits.map(({ confidence }) => confidence));
  return {
    audio: unique(habits.flatMap(({ audio }) => audio)),
    confidence: shared ? Math.min(confidence, sharedJapanConfidence) : confidence,
    basis: 'region',
    reason: shared
      ? `a ${habits.map(({ label }) => label).join(' and ')} release, which on this platform may hold English too`
      : `a ${habits.map(({ label }) => label).join(' and ')} release, usually in its own language only`,
  };
}

function countryLanguagesIn(name: string): string[] {
  const found = [...name.matchAll(parenthesised)].flatMap((match) =>
    (match[1] ?? '').split(',').flatMap((part) => {
      const language = countryLanguages[part.trim().toLowerCase()];
      return language === undefined ? [] : [language];
    }),
  );
  return unique(found);
}

function readHabit(habit: GameGroupHabit): GameReading {
  return {
    audio: [...habit.languages],
    confidence: habit.confidence,
    basis: 'group_habit',
    reason: `${habit.name} usually releases in ${habit.languages.join(' and ')}`,
  };
}

const unique = <Value>(values: readonly Value[]) => [...new Set(values)];

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((code) => b.includes(code));
