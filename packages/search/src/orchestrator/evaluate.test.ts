import {
  EpisodeSchema,
  IndexerIdSchema,
  ReleaseSchema,
  SeasonIdSchema,
  TitleSchema,
} from '@arrhub/contracts';
import type { Episode, LibraryItem, Release } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { evaluate, outsideScope, runtimeOf } from './evaluate.js';
import type { EvaluateContext } from './evaluate.js';

const at = '2026-12-01T00:00:00.000Z';
const titleId = '10000000-0000-4000-8000-000000000001';
const seasonId = SeasonIdSchema.parse('20000000-0000-4000-8000-000000000001');
const strict = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a');
const loose = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000b');

const episode = (number: number): Episode =>
  EpisodeSchema.parse({
    id: `30000000-0000-4000-8000-0000000000${String(number).padStart(2, '0')}`,
    titleId,
    seasonId,
    seasonNumber: 1,
    episodeNumber: number,
    monitored: true,
    runtimeMinutes: 45,
    createdAt: at,
    updatedAt: at,
  });

const episodes = [episode(1), episode(2), episode(3)];
const item: LibraryItem = {
  title: TitleSchema.parse({
    id: titleId,
    mediaType: 'series',
    title: 'Show',
    alternativeTitles: [],
    externalIds: { tvdb: '1' },
    monitored: true,
    waitForMatch: false,
    createdAt: at,
    updatedAt: at,
  }),
  episodes,
};

let count = 0;
const release = (name: string, indexerId = loose, seeders = 10): Release =>
  ReleaseSchema.parse({
    id: `40000000-0000-4000-8000-0000000000${String((count += 1)).padStart(2, '0')}`,
    titleId,
    parsed: {
      rawTitle: name,
      alternativeTitles: [],
      seasons: [1],
      episodes: [],
      absoluteEpisodes: [],
      complete: false,
      audioLanguages: [],
      subtitleLanguages: [],
      languageTokens: [],
      proper: false,
      repack: false,
      quality: 'WEBDL-1080p',
    },
    releaseName: name,
    indexerId,
    downloadUrl: 'https://indexer.example/download?apikey=secret',
    guid: 'secret-guid',
    sizeBytes: 3 * 1024 ** 3,
    seeders,
    categories: [5000],
    attributes: {},
    createdAt: at,
  });

const context: EvaluateContext = {
  item,
  scope: { kind: 'season', seasonNumber: 1 },
  profile: { allowedQualities: ['WEBDL-1080p'], sizeLimits: [] },
  minSeeders: (id) => (id === strict ? 20 : 1),
  blocklist: [],
};

describe('evaluate', () => {
  it('rejects what is outside the scope, and seeders by each indexer', () => {
    const pack = release('Show.S01.1080p');
    const single = release('Show.S01E01.1080p');
    const thin = release('Show.S01.1080p.Thin', strict, 5);
    const other = release('Other.S01.1080p');
    const result = evaluate(
      [
        { release: pack, match: { matches: true, episodes } },
        { release: single, match: { matches: true, episodes: [episode(1)] } },
        { release: thin, match: { matches: true, episodes } },
        { release: other, match: { matches: false, reason: 'a different title: Other' } },
      ],
      context,
    );
    expect(result.entries.map((e) => e.releaseId)).toEqual([pack.id]);
    expect(result.rejected).toEqual([
      { releaseId: single.id, code: 'wrong_title', reason: 'It is not the whole of season 1' },
      { releaseId: thin.id, code: 'seeders', reason: '5 seeders, under the minimum of 20' },
      { releaseId: other.id, code: 'wrong_title', reason: 'a different title: Other' },
    ]);
    expect(result.offers).toEqual([]);
    const shown = JSON.stringify(result.releases);
    expect(shown).not.toContain('secret');
    expect(result.releases).toHaveLength(4);
  });

  it("gives the rule score the release group's reputation, ranking a trusted group first", () => {
    const trusted = release('Show.S01.1080p-GOOD');
    const doubted = release('Show.S01.1080p-BAD');
    const found = [doubted, trusted].map((r) => ({
      release: r,
      match: { matches: true as const, episodes },
    }));
    const plain = evaluate(found, context);
    expect(plain.scores.get(trusted.id)?.parts.reputation).toBe(5);
    const result = evaluate(found, {
      ...context,
      reputation: (r) => (r.id === trusted.id ? 1 : 0),
    });
    expect(result.scores.get(trusted.id)?.parts.reputation).toBe(10);
    expect(result.scores.get(doubted.id)?.parts.reputation).toBe(0);
    expect(result.entries.map((e) => e.releaseId)).toEqual([trusted.id, doubted.id]);
  });

  it('checks an episode search holds the episode', () => {
    const scope = { kind: 'episode' as const, episode: episode(2) };
    expect(outsideScope([episode(1)], item, scope)).toBe('It does not hold S01E02');
    expect(outsideScope(episodes, item, scope)).toBeUndefined();
  });

  it('multiplies the size limit by the episodes in the scope', () => {
    expect(runtimeOf(item, { kind: 'season', seasonNumber: 1 })).toEqual({
      mediaType: 'series',
      minutes: 45,
      episodes: 3,
    });
  });
});
