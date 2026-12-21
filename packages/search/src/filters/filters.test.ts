import type { IndexerId, ReleaseId, TitleId } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import {
  checkBlocklist,
  checkLanguage,
  checkQuality,
  checkRelease,
  checkReleaseSize,
  checkSeeders,
  findBlock,
} from './filters.js';
import type { BlockedRelease, LanguageHook, ShortlistRelease, ShortlistTitle } from './filters.js';

const mb = 1024 * 1024;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const release = (
  fields: Partial<Omit<ShortlistRelease, 'parsed'>> = {},
  parsed: Partial<ShortlistRelease['parsed']> = {},
): ShortlistRelease => ({
  id: uuid(1) as ReleaseId,
  releaseName: 'Film.2020.1080p.WEB-DL-GRP',
  indexerId: uuid(100) as IndexerId,
  sizeBytes: 5000 * mb,
  seeders: 20,
  ...fields,
  parsed: {
    rawTitle: 'Film.2020.1080p.WEB-DL-GRP',
    alternativeTitles: [],
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    quality: 'WEBDL-1080p',
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
    ...parsed,
  },
});

// 100 minutes: 1000 MB to 10,000 MB.
const title: ShortlistTitle = {
  profile: {
    allowedQualities: ['WEBDL-720p', 'WEBDL-1080p'],
    sizeLimits: [
      { quality: 'WEBDL-1080p', minMbPerMinute: 10, preferredMbPerMinute: 50, maxMbPerMinute: 100 },
    ],
  },
  runtime: { mediaType: 'film', minutes: 100 },
};

describe('checkQuality', () => {
  it('passes a quality the profile allows', () => {
    expect(checkQuality(release(), title.profile)).toEqual({ ok: true });
  });

  it('refuses one it does not, or an unknown one', () => {
    expect(checkQuality(release({}, { quality: 'CAM' }), title.profile)).toEqual({
      ok: false,
      code: 'quality',
      reason: 'CAM is not allowed by the profile',
    });
    const unknown = release();
    delete unknown.parsed.quality;
    expect(checkQuality(unknown, title.profile)).toMatchObject({
      ok: false,
      code: 'quality',
    });
  });
});

describe('checkReleaseSize', () => {
  it('passes a size inside the limit', () => {
    expect(checkReleaseSize(release(), title)).toEqual({ ok: true });
  });

  it('refuses one over or under, with the numbers', () => {
    expect(checkReleaseSize(release({ sizeBytes: 12_000 * mb }), title)).toEqual({
      ok: false,
      code: 'too_big',
      reason: '11.7 GB is over the 9.8 GB limit',
    });
    expect(checkReleaseSize(release({ sizeBytes: 500 * mb }), title)).toEqual({
      ok: false,
      code: 'too_small',
      reason: '0.5 GB is under the 1.0 GB minimum',
    });
  });

  it('says when the runtime was a guess', () => {
    const guessed = { ...title, runtime: { mediaType: 'film' as const } };
    expect(checkReleaseSize(release({ sizeBytes: 20_000 * mb }), guessed)).toMatchObject({
      reason: expect.stringContaining('guessed runtime') as string,
    });
  });

  it('passes through unknown_episodes for a season pack with no count', () => {
    const series = { ...title, runtime: { mediaType: 'series' as const, minutes: 45 } };
    const pack = release({}, { seasons: [1], complete: true });
    expect(checkReleaseSize(pack, series)).toMatchObject({ ok: false, code: 'unknown_episodes' });
    expect(
      checkReleaseSize(pack, { ...series, runtime: { ...series.runtime, episodes: 2 } }),
    ).toEqual({ ok: true });
  });
});

describe('checkSeeders', () => {
  it('passes at or above the minimum', () => {
    expect(checkSeeders(release({ seeders: 1 }))).toEqual({ ok: true });
    expect(checkSeeders(release({ seeders: 5 }), 5)).toEqual({ ok: true });
  });

  it('refuses below it', () => {
    expect(checkSeeders(release({ seeders: 0 }))).toEqual({
      ok: false,
      code: 'seeders',
      reason: '0 seeders, under the minimum of 1',
    });
    expect(checkSeeders(release({ seeders: 4 }), 5)).toMatchObject({ ok: false });
  });

  it('passes a release with no seeder count', () => {
    const unknown = release();
    delete unknown.seeders;
    expect(checkSeeders(unknown, 5)).toEqual({ ok: true });
  });
});

describe('checkBlocklist', () => {
  const entry = (fields: Partial<BlockedRelease> = {}): BlockedRelease => ({
    releaseName: 'Film.2020.1080p.WEB-DL-GRP',
    reason: 'bad_language',
    ...fields,
  });

  it('passes with no entries', () => {
    expect(checkBlocklist(release())).toEqual({ ok: true });
  });

  it('blocks the same name at any indexer, ignoring case', () => {
    expect(
      checkBlocklist(release(), [entry({ releaseName: 'film.2020.1080p.web-dl-grp' })]),
    ).toEqual({
      ok: false,
      code: 'blocklisted',
      reason: 'Blocklisted (bad language)',
    });
  });

  it('blocks a name only at its indexer when it has one', () => {
    const other = uuid(101) as IndexerId;
    expect(checkBlocklist(release(), [entry({ indexerId: other })])).toEqual({ ok: true });
    expect(checkBlocklist(release({ indexerId: other }), [entry({ indexerId: other })]).ok).toBe(
      false,
    );
  });

  it('matches by torrent when both have a hash', () => {
    const hashed = release({ infoHash: 'a'.repeat(40) });
    expect(checkBlocklist(hashed, [entry({ infoHash: 'A'.repeat(40) })]).ok).toBe(false);
    expect(checkBlocklist(hashed, [entry({ infoHash: 'b'.repeat(40) })]).ok).toBe(true);
  });

  it('matches by release id, and not across titles', () => {
    const renamed = entry({ releaseId: uuid(1) as ReleaseId, releaseName: 'Other' });
    expect(findBlock(release(), [renamed])).toBe(renamed);
    const titled = release({ titleId: uuid(200) as TitleId });
    expect(findBlock(titled, [entry({ titleId: uuid(201) as TitleId })])).toBeUndefined();
  });
});

describe('checkLanguage', () => {
  it('passes everything in phase 1', () => {
    expect(checkLanguage(release(), 'english_required')).toEqual({ ok: true });
  });

  it('refuses what the hook refuses, with its reason', () => {
    const hook: LanguageHook = (_, preference) =>
      preference === 'english_required' ? { ok: false, reason: 'No English audio' } : { ok: true };
    expect(checkLanguage(release(), 'english_required', hook)).toEqual({
      ok: false,
      code: 'language',
      reason: 'No English audio',
    });
    expect(checkLanguage(release(), 'any', hook)).toEqual({ ok: true });
  });
});

describe('checkRelease', () => {
  it('passes a good release', () => {
    expect(checkRelease(release(), title).failures).toEqual([]);
  });

  it('lists every failure in order', () => {
    const bad = release({ sizeBytes: 500 * mb, seeders: 0 });
    const check = checkRelease(bad, title, {
      blocklist: [{ releaseName: bad.releaseName, reason: 'manual' }],
      language: () => ({ ok: false, reason: 'No English audio' }),
    });
    expect(check.failures.map(({ code }) => code)).toEqual([
      'too_small',
      'seeders',
      'blocklisted',
      'language',
    ]);
  });

  it("doesn't ask a game's release for a video quality", () => {
    const game = release();
    delete game.parsed.quality;
    const games: ShortlistTitle = {
      profile: { allowedQualities: [], sizeLimits: [] },
      runtime: { mediaType: 'game' },
    };
    expect(checkRelease(game, games).failures).toEqual([]);
    expect(checkRelease(game, title).failures.map(({ code }) => code)).toEqual(['quality']);
  });

  it('asks the hook with the title preference, or any', () => {
    const asked: string[] = [];
    const language: LanguageHook = (_, preference) => {
      asked.push(preference);
      return { ok: true };
    };
    checkRelease(release(), title, { language });
    checkRelease(release(), { ...title, languagePreference: 'english_required' }, { language });
    expect(asked).toEqual(['any', 'english_required']);
  });
});
