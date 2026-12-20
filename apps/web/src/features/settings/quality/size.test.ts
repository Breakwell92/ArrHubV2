import { expect, it } from 'vitest';
import {
  describeRange,
  episodeMinutes,
  filmMinutes,
  formatGigabytes,
  fromThumbs,
  sliderEnd,
  toGigabytes,
  toThumbs,
} from './size';

it('turns MB per minute into GB for a film and an episode', () => {
  expect(toGigabytes(80, filmMinutes)).toBeCloseTo(9.375);
  expect(formatGigabytes(toGigabytes(80, filmMinutes))).toBe('9.4 GB');
  expect(formatGigabytes(toGigabytes(80, episodeMinutes))).toBe('3.5 GB');
  expect(formatGigabytes(toGigabytes(600, filmMinutes))).toBe('70 GB');
  expect(formatGigabytes(0)).toBe('0.0 GB');
});

it('describes the range, with no upper limit', () => {
  const limit = { quality: 'WEBDL-1080p', minMbPerMinute: 5, maxMbPerMinute: 80 };
  expect(describeRange(limit, filmMinutes)).toBe('0.6–9.4 GB');
  expect(describeRange({ quality: 'x', minMbPerMinute: 5 }, filmMinutes)).toBe('0.6 GB and up');
});

it('ends the slider past anything saved', () => {
  expect(sliderEnd({ resolution: 720 }, { quality: 'x', minMbPerMinute: 0 })).toBe(100);
  expect(
    sliderEnd({ resolution: 1080 }, { quality: 'x', minMbPerMinute: 0, maxMbPerMinute: 80 }),
  ).toBe(200);
  expect(
    sliderEnd({ resolution: 1080 }, { quality: 'x', minMbPerMinute: 0, maxMbPerMinute: 250 }),
  ).toBe(400);
  expect(
    sliderEnd({ resolution: 2160 }, { quality: 'x', minMbPerMinute: 0, maxMbPerMinute: 900 }),
  ).toBe(1350);
  expect(sliderEnd(undefined, { quality: 'x', minMbPerMinute: 0, maxMbPerMinute: 30 })).toBe(100);
});

it('round-trips a limit through the slider, with the end meaning no limit', () => {
  const limit = { quality: 'q', minMbPerMinute: 5, preferredMbPerMinute: 40, maxMbPerMinute: 80 };
  expect(fromThumbs('q', toThumbs(limit, 400), 400)).toEqual(limit);
  expect(toThumbs({ quality: 'q', minMbPerMinute: 5 }, 400)).toEqual([5, 400, 400]);
  expect(fromThumbs('q', [5, 400, 400], 400)).toEqual({ quality: 'q', minMbPerMinute: 5 });
  expect(fromThumbs('q', [0, 0, 0], 400)).toEqual({ quality: 'q', minMbPerMinute: 0 });
  expect(fromThumbs('q', [5, 30, 400], 400)).toEqual({
    quality: 'q',
    minMbPerMinute: 5,
    preferredMbPerMinute: 30,
  });
});
