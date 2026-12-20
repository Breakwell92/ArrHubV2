import { describe, expect, it } from 'vitest';
import { ParsedReleaseSchema, ReleaseSchema } from './releases.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

const parsed = {
  rawTitle: 'Show.S01E02.1080p.WEB-DL.x264-GRP',
  alternativeTitles: [],
  seasons: [1],
  episodes: [2],
  absoluteEpisodes: [],
  complete: false,
  audioLanguages: ['en'],
  subtitleLanguages: ['en'],
  languageTokens: [],
  proper: false,
  repack: false,
};

const release = {
  id: uuid,
  parsed,
  releaseName: 'Show.S01E02.1080p.WEB-DL.x264-GRP',
  indexerId: uuid,
  downloadUrl: 'https://indexer.example/t/1.torrent',
  sizeBytes: 1000,
  categories: [],
  attributes: {},
  createdAt: now,
};

describe('ParsedReleaseSchema', () => {
  it('accepts a single episode', () => {
    expect(ParsedReleaseSchema.safeParse(parsed).success).toBe(true);
  });
  it('accepts a daily show named by air date', () => {
    const daily = { ...parsed, seasons: [], episodes: [], airDate: '2026-01-05' };
    expect(ParsedReleaseSchema.safeParse(daily).success).toBe(true);
    expect(ParsedReleaseSchema.safeParse({ ...daily, airDate: '05.01.2026' }).success).toBe(false);
  });
  it('accepts a full season pack with empty episodes', () => {
    expect(
      ParsedReleaseSchema.safeParse({ ...parsed, seasons: [1], episodes: [], absoluteEpisodes: [] })
        .success,
    ).toBe(true);
  });
  it('accepts a multi-episode release', () => {
    expect(ParsedReleaseSchema.safeParse({ ...parsed, episodes: [2, 3, 4] }).success).toBe(true);
  });
  it('accepts a known game platform and rejects others', () => {
    expect(ParsedReleaseSchema.safeParse({ ...parsed, platform: 'switch' }).success).toBe(true);
    expect(ParsedReleaseSchema.safeParse({ ...parsed, platform: 'stadium' }).success).toBe(false);
  });
  it('describes an anime batch and a corrected special', () => {
    const batch = {
      ...parsed,
      alternativeTitles: ['Sousou no Frieren'],
      complete: true,
      languageTokens: ['Dual-Audio'],
    };
    expect(ParsedReleaseSchema.safeParse(batch).success).toBe(true);
    const ova = { ...parsed, special: 'ova', version: 2 };
    expect(ParsedReleaseSchema.safeParse(ova).success).toBe(true);
    expect(ParsedReleaseSchema.safeParse({ ...ova, special: 'trailer' }).success).toBe(false);
    expect(ParsedReleaseSchema.safeParse({ ...ova, version: 0 }).success).toBe(false);
  });
  it('accepts proper and repack flags', () => {
    expect(ParsedReleaseSchema.safeParse({ ...parsed, proper: true, repack: true }).success).toBe(
      true,
    );
  });
  it('rejects episodes spanning multiple seasons', () => {
    expect(
      ParsedReleaseSchema.safeParse({ ...parsed, seasons: [1, 2], episodes: [3, 4] }).success,
    ).toBe(false);
  });
  it('rejects duplicates and invalid language codes', () => {
    expect(ParsedReleaseSchema.safeParse({ ...parsed, episodes: [2, 2] }).success).toBe(false);
    expect(ParsedReleaseSchema.safeParse({ ...parsed, seasons: [1, 1] }).success).toBe(false);
    expect(ParsedReleaseSchema.safeParse({ ...parsed, audioLanguages: ['banana!!'] }).success).toBe(
      false,
    );
    expect(
      ParsedReleaseSchema.safeParse({ ...parsed, subtitleLanguages: ['en', 'en'] }).success,
    ).toBe(false);
  });
  it('rejects removed fields and missing required arrays', () => {
    expect(ParsedReleaseSchema.safeParse({ ...parsed, languages: ['en'] }).success).toBe(false);
    expect(ParsedReleaseSchema.safeParse({ ...parsed, ripType: 'BluRay' }).success).toBe(false);
    expect(ParsedReleaseSchema.safeParse({ ...parsed, episodes: undefined }).success).toBe(false);
  });
});

describe('ReleaseSchema', () => {
  it('accepts a release with an http download URL', () => {
    expect(ReleaseSchema.safeParse(release).success).toBe(true);
  });
  it('accepts magnet and https download URLs and an optional infoHash', () => {
    expect(
      ReleaseSchema.safeParse({
        ...release,
        downloadUrl: 'magnet:?xt=urn:btih:' + 'a'.repeat(40),
        infoHash: 'a'.repeat(40),
      }).success,
    ).toBe(true);
    expect(
      ReleaseSchema.safeParse({ ...release, downloadUrl: 'https://example.com/x.torrent' }).success,
    ).toBe(true);
  });
  it('rejects ftp and relative download URLs', () => {
    expect(
      ReleaseSchema.safeParse({ ...release, downloadUrl: 'ftp://example.com/x' }).success,
    ).toBe(false);
    expect(ReleaseSchema.safeParse({ ...release, downloadUrl: '/x.torrent' }).success).toBe(false);
  });
  it('rejects a details link that is not a web address', () => {
    expect(ReleaseSchema.safeParse({ ...release, detailsUrl: 'javascript:alert(1)' }).success).toBe(
      false,
    );
  });
  it('rejects removed fields and bad info hashes', () => {
    expect(ReleaseSchema.safeParse({ ...release, qualityName: '1080p' }).success).toBe(false);
    expect(ReleaseSchema.safeParse({ ...release, scope: 'episode' }).success).toBe(false);
    expect(ReleaseSchema.safeParse({ ...release, languages: ['en'] }).success).toBe(false);
    expect(ReleaseSchema.safeParse({ ...release, infoHash: 'a'.repeat(41) }).success).toBe(false);
  });
});
