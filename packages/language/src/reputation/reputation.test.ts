import type {
  GrabId,
  IndexerId,
  LanguageCode,
  LanguageSignal,
  LanguageStage,
  LanguageStageRelease,
  LanguageVerdict,
  MediaType,
  ReleaseId,
  TitleId,
} from '@arrhub/contracts';
import { openMemoryDatabase } from '@arrhub/db';
import { animeReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { GroupHabits } from '../stages/name/groups.js';
import { ReleaseNameStage } from '../stages/name/name-stage.js';
import type { PostCheckOutcome } from '../stages/postcheck/check.js';
import { mergeSignals } from '../verdict/merge.js';
import { claimResults } from './outcome.js';
import { LanguageReputation } from './reputation.js';

const at = '2026-12-21T10:00:00.000Z';
const day = 24 * 60 * 60 * 1000;
const indexerId = '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as IndexerId;
const groups = new GroupHabits([{ name: 'Yameii', audio: 'en', confidence: 0.7 }]);

function release(name: string): LanguageStageRelease {
  return {
    id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
    parsed: animeReleaseParser.parse(name),
    releaseName: name,
    indexerId,
    sizeBytes: 1,
    categories: [],
    attributes: {},
    createdAt: at,
  };
}

const signal = (stage: LanguageStage, audio: string[]): LanguageSignal => ({
  stage,
  audioLanguages: audio as LanguageCode[],
  subtitleLanguages: [],
  confidence: 0.95,
  reasons: ['said so'],
  checkedAt: at,
});

function outcome(
  name: string,
  fileAudio: string[],
  mediaType: MediaType = 'anime',
): PostCheckOutcome {
  const found = mergeSignals([signal('downloaded_file_check', fileAudio)], at) as LanguageVerdict;
  const subject = release(name);
  return {
    correct: true,
    titleId: '0b5c3a52-8d0c-4c4e-9f0e-0000000000a1' as TitleId,
    releaseId: subject.id,
    grabId: '0b5c3a52-8d0c-4c4e-9f0e-0000000000b1' as GrabId,
    releaseName: name,
    indexerId,
    found,
    release: subject,
    title: { mediaType, originalLanguage: 'ja' as LanguageCode },
  };
}

const setup = (start = at) => {
  const database = openMemoryDatabase();
  let now = new Date(start);
  const reputation = new LanguageReputation({
    store: database.reputation,
    groups,
    now: () => now,
  });
  const advance = (days: number) => {
    now = new Date(now.getTime() + days * day);
  };
  return { database, reputation, advance };
};

describe('what an outcome says', () => {
  it('counts a claim right when the file holds every language it named', () => {
    expect(claimResults(outcome('[Judas] Show - 01 (Dual Audio)', ['ja', 'en']), groups)).toEqual([
      { kind: 'release_group', key: 'Judas', claim: 'dual_audio', correct: true },
      { kind: 'indexer', key: indexerId, claim: 'dual_audio', correct: true },
    ]);
  });

  it('counts it wrong when a claimed language is missing, whatever the preference', () => {
    expect(claimResults(outcome('[Judas] Show - 01 (Dual Audio)', ['ja']), groups)).toEqual([
      { kind: 'release_group', key: 'Judas', claim: 'dual_audio', correct: false },
      { kind: 'indexer', key: indexerId, claim: 'dual_audio', correct: false },
    ]);
  });

  it("counts a group's habit against the group alone", () => {
    expect(claimResults(outcome('[Yameii] Show - 01 [1080p]', ['ja']), groups)).toEqual([
      { kind: 'release_group', key: 'Yameii', claim: 'group_habit', correct: false },
    ]);
  });

  it('counts nothing when the name claims no audio or the file shows none', () => {
    expect(claimResults(outcome('[Other] Show - 01 [1080p]', ['ja']), groups)).toEqual([]);
    expect(claimResults(outcome('[Judas] Show - 01 (Dual Audio)', []), groups)).toEqual([]);
  });
});

describe('LanguageReputation', () => {
  it('stores each outcome per group, indexer and claim, and lists them', () => {
    const { database, reputation } = setup();
    reputation.record(outcome('[Judas] Show - 01 (Dual Audio)', ['ja', 'en']));
    reputation.record(outcome('[Judas] Show - 02 (Dual Audio)', ['ja']));
    expect(database.reputation.get('release_group', 'Judas', 'dual_audio')).toMatchObject({
      correct: 1,
      wrong: 1,
      updatedAt: at,
    });
    expect(reputation.list()).toEqual([
      { kind: 'indexer', key: indexerId, claim: 'dual_audio', correct: 1, wrong: 1, updatedAt: at },
      {
        kind: 'release_group',
        key: 'Judas',
        claim: 'dual_audio',
        correct: 1,
        wrong: 1,
        updatedAt: at,
      },
    ]);
  });

  it('fades old outcomes when it adds one and when it reads', () => {
    const { database, reputation, advance } = setup();
    reputation.record(outcome('[Judas] Show - 01 (Dual Audio)', ['ja']));
    reputation.record(outcome('[Judas] Show - 02 (Dual Audio)', ['ja']));
    advance(90);
    expect(reputation.list()[1]).toMatchObject({ correct: 0, wrong: 1, updatedAt: at });
    reputation.record(outcome('[Judas] Show - 03 (Dual Audio)', ['ja', 'en']));
    const stored = database.reputation.get('release_group', 'Judas', 'dual_audio');
    expect(stored?.correct).toBe(1);
    expect(stored?.wrong).toBeCloseTo(1);
    advance(90);
    expect(reputation.trust('release_group', 'Judas', 'dual_audio')).toBeCloseTo(0.5);
  });

  it('keeps one spelling of a group and matches it without case', () => {
    const { reputation } = setup();
    reputation.record(outcome('[Judas] Show - 01 (Dual Audio)', ['ja']));
    reputation.record(outcome('[judas] Show - 02 (Dual Audio)', ['ja']));
    const groupsListed = reputation.list().filter(({ kind }) => kind === 'release_group');
    expect(groupsListed).toEqual([expect.objectContaining({ key: 'Judas', wrong: 2 })]);
    expect(reputation.trust('release_group', 'JUDAS', 'dual_audio')).toBeCloseTo(2 / 6);
  });

  it('gives stage 1 a prior only for a record it has, per claim', () => {
    const { reputation } = setup();
    expect(reputation.trust('release_group', 'Judas', 'dual_audio')).toBeUndefined();
    reputation.record(outcome('[Judas] Show - 01 (Dual Audio)', ['ja']));
    expect(reputation.trust('release_group', 'Judas', 'dual_audio')).toBeCloseTo(0.4);
    expect(reputation.trust('release_group', 'Judas', 'multi_audio')).toBeUndefined();
    expect(reputation.trust('indexer', indexerId, 'dual_audio')).toBeCloseTo(0.4);
  });

  it("lowers stage 1's confidence for a group whose claims proved wrong", async () => {
    const { reputation } = setup();
    const name = '[Judas] Show - 01 (Dual Audio)';
    const context = {
      title: { mediaType: 'anime' as const, title: 'Show', originalLanguage: 'ja' as LanguageCode },
      preference: 'english_preferred' as const,
      signals: [],
      findings: {},
    };
    const confidence = async () =>
      (await new ReleaseNameStage({ groups, reputation }).evaluate(release(name), context))?.signal
        ?.confidence ?? 0;
    const before = await confidence();
    for (let episode = 0; episode < 10; episode += 1) {
      reputation.record(outcome(name, ['ja']));
    }
    expect(await confidence()).toBeLessThan(before * 0.75);
  });

  it("scores a group's record across its claims for the rule score", () => {
    const { reputation } = setup();
    const judas = { indexerId, parsed: { releaseGroup: 'Judas' } };
    expect(reputation.releaseFit(judas)).toBe(0.5);
    expect(reputation.releaseFit({ indexerId, parsed: {} })).toBe(0.5);
    for (let episode = 0; episode < 6; episode += 1) {
      reputation.record(outcome('[Judas] Show - 01 (Dual Audio)', ['ja', 'en']));
      reputation.record(outcome('[Judas] Show - 01 (Multi Audio)', ['ja', 'en']));
    }
    expect(reputation.releaseFit(judas)).toBeCloseTo(14 / 16);
  });

  it('reuses a read of the store for stage 1 until something is recorded', () => {
    const { database, reputation } = setup();
    reputation.record(outcome('[Judas] Show - 01 (Dual Audio)', ['ja']));
    expect(reputation.list()).toHaveLength(2);
    database.reputation.save({
      kind: 'release_group',
      key: 'Other',
      claim: 'dual_audio',
      correct: 1,
      wrong: 0,
      updatedAt: at,
    });
    expect(reputation.trust('release_group', 'Other', 'dual_audio')).toBeUndefined();
    reputation.record(outcome('[Judas] Show - 02 (Dual Audio)', ['ja']));
    expect(reputation.trust('release_group', 'Other', 'dual_audio')).toBeCloseTo(0.6);
  });
});
