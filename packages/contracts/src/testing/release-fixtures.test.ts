import { describe, expect, it } from 'vitest';
import { ParsedReleaseSchema } from '../domain/releases.js';
import { loadReleaseCases } from './load-release-cases.js';

const cases = loadReleaseCases();

const QUALITIES =
  /^(WORKPRINT|CAM|TELESYNC|TELECINE|DVDSCR|REGIONAL|SDTV|DVD|DVD-R|BR-DISK|Raw-HD|(HDTV|WEBDL|WEBRip|Bluray)-(480|576|720|1080|2160)p|Remux-(1080|2160)p)$/;
const SOURCES = new Set([
  ...['CAM', 'TELESYNC', 'TELECINE', 'WORKPRINT', 'DVD', 'TV'],
  ...['WEB-DL', 'WEBRip', 'BluRay', 'Remux'],
]);

const duplicates = (values: string[]) =>
  values.filter((value, index) => values.indexOf(value) !== index);

describe('the golden release names', () => {
  it('has at least 500 cases, with every media type', () => {
    expect(cases.length).toBeGreaterThanOrEqual(500);
    for (const mediaType of ['film', 'series', 'anime'] as const) {
      expect(loadReleaseCases({ mediaType }).length).toBeGreaterThanOrEqual(100);
    }
  });

  it('has at least 150 anime cases that matter for dubs', () => {
    expect(loadReleaseCases({ mediaType: 'anime', tag: 'dub' }).length).toBeGreaterThanOrEqual(150);
  });

  it('has a games section of invented names', () => {
    const games = loadReleaseCases({ mediaType: 'game' });
    expect(games.length).toBeGreaterThanOrEqual(80);
    expect(games.every((entry) => entry.source.kind === 'invented')).toBe(true);
  });

  it('has unique ids and names', () => {
    expect(duplicates(cases.map((entry) => entry.id))).toEqual([]);
    expect(duplicates(cases.map((entry) => entry.name))).toEqual([]);
  });

  it('uses one set of quality and source names', () => {
    for (const { id, expected } of cases) {
      if (expected.quality) expect(expected.quality, id).toMatch(QUALITIES);
      if (expected.source) expect(SOURCES.has(expected.source), id).toBe(true);
    }
  });

  it('expects only what ParsedRelease can hold', () => {
    const empty = {
      ...{ alternativeTitles: [], seasons: [], episodes: [], absoluteEpisodes: [] },
      ...{ audioLanguages: [], subtitleLanguages: [], languageTokens: [] },
      ...{ complete: false, proper: false, repack: false },
    };
    for (const { id, name, expected, language } of cases) {
      const known = Object.fromEntries(
        Object.entries(expected).filter(([, value]) => value !== null),
      );
      const parsed = {
        ...empty,
        ...known,
        rawTitle: name,
        audioLanguages: language?.name.audio ?? [],
        subtitleLanguages: language?.name.subtitles ?? [],
      };
      expect(ParsedReleaseSchema.safeParse(parsed).error, id).toBeUndefined();
    }
  });

  it('keeps the language tags in step with the labels', () => {
    for (const { id, language, tags } of cases) {
      const name = language?.name;
      const silent = name?.audio === null && name.subtitles === null && name.claims.length === 0;
      expect(tags.includes('name_says_nothing'), id).toBe(silent);

      const actual = language?.actual;
      const audio = actual?.audio ?? [];
      const noEnglish =
        audio.length > 0 && !actual?.partial && !audio.some((code) => /^en\b/.test(code));
      expect(tags.includes('no_english_audio'), id).toBe(noEnglish);
    }
  });

  it('holds no magnet link, info hash, email address or URL with credentials', () => {
    for (const entry of cases) {
      const line = JSON.stringify(entry);
      expect(line, entry.id).not.toMatch(/magnet:|urn:btih|announce|passkey|apikey/i);
      expect(line, entry.id).not.toMatch(/\b([0-9a-f]{40}|[0-9a-f]{64}|[a-z2-7]{32})\b/i);
      expect(line, entry.id).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);

      const urls = line.match(/https?:\/\/[^\s"\\]+/g) ?? [];
      // The only link in a case is the public page it came from.
      expect(urls, entry.id).toEqual(entry.source.kind === 'listing' ? [entry.source.url] : []);
      for (const url of urls) {
        const { username, password, search } = new URL(url);
        expect(username + password + search, entry.id).toBe('');
      }
    }
  });
});
