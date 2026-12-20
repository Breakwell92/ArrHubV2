import { loadReleaseCases } from '@arrhub/contracts/testing';
import { describe, expect, it } from 'vitest';
import { animeReleaseParser, filmReleaseParser, seriesReleaseParser } from './index.js';

const parsers = { film: filmReleaseParser, series: seriesReleaseParser, anime: animeReleaseParser };

// The tests check their own time limits, so vitest's limit of 5 seconds a test is raised.
const TIMEOUT = 30_000;

// Time for 10,000 names. Shared CI machines vary a lot from run to run, so the limit is well above
// the usual time (about 0.4 s for films and series, 0.7 s for anime here). A slow pattern takes far
// longer than this, and that is what the test is here to catch.
const LIMIT_MS = { film: 3000, series: 3000, anime: 4000 };

/** The quickest of a few runs, so that a busy machine doesn't fail the test. */
function fastest(run: () => void): number {
  let best = Infinity;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe.each(['film', 'series', 'anime'] as const)('%s parser', (mediaType) => {
  const parse = (name: string) => parsers[mediaType].parse(name);

  it(
    'reads 10,000 names in time',
    () => {
      const golden = loadReleaseCases({ mediaType }).map((entry) => entry.name);
      // All different, so that nothing is gained from seeing a name again.
      const names = Array.from(
        { length: 10_000 },
        (_, index) => `${String(index)} ${golden[index % golden.length] ?? ''}`,
      );
      const time = fastest(() => {
        for (const name of names) parse(name);
      });
      expect(time).toBeLessThan(LIMIT_MS[mediaType]);
    },
    TIMEOUT,
  );

  const pieces = [
    ...['a', '1', ' ', '.', '-', '_', '[', ']', '(', ')', '/', '|', 'я', '全', '𝒳', '\0', '\n'],
    ...[
      '[a]',
      '(a)',
      '[a',
      '1-',
      'S01',
      'S01E01',
      'E01',
      '-01',
      '1x01',
      'S1 ',
      '2012 ',
      '2012.12.',
    ],
    ...['a.', 'a-', 'A.K.A.', ' AKA ', ' / ', 'Sub ', 'Eng ', 'Cat ', 'Sub Eng ', '| D, ', '-GRP'],
    ...['German ', 'Extended ', 'Directors Cut ', 'WEB ', 'BD ', '1080p ', '4k ', 'DVD-', '-RP'],
    ...['www.a', 'a.com ', '[第01-15集]', '字幕', '简', 'Part ', 'Season ', 'of ', ' от a'],
    // What anime names are made of.
    ...[' - 01', ' - 1', '01-', '-01-', 'v2', '[01]', '(01)', '[01-', '01~', ' - 1.5', '1.5.'],
    ...['Batch ', 'OVA ', '★', ' | ', '][', '[CHS]', '[简繁]', '(a, b)', '第1', '話', '1话'],
    ...['S2 ', '2nd Season ', 'Season 1,', 'S1 + ', '1920x1080 ', '[ABCD1234]', '(JA)', 'Eng-'],
  ];
  const endings = ['', '!', ']', ')', '-GRP', ' 1080p', '.S01E01', ' (2012) 1080p WEB-DL'];

  it(
    'stays fast on long hostile names',
    () => {
      for (const piece of pieces) {
        for (const ending of endings) {
          const fits = piece.repeat(Math.floor((990 - ending.length) / piece.length)) + ending;
          for (const name of [fits, `Show ${fits}`, piece.repeat(50_000) + ending]) {
            const time = fastest(() => parse(name));
            expect(time, `${JSON.stringify(piece)} and ${JSON.stringify(ending)}`).toBeLessThan(50);
          }
        }
      }
    },
    TIMEOUT,
  );

  it('never throws and keeps the name as it was', () => {
    for (const name of ['', ' ', '...', '\ud800', '[]', '()', 'S', ...pieces]) {
      expect(parse(name).rawTitle).toBe(name);
    }
  });

  it('gives the same answer every time', () => {
    const name = 'Show.S01E01-E03.2019.German.DL.1080p.WEB.H264-GRP';
    expect(parse(name)).toEqual(parse(name));
  });
});
