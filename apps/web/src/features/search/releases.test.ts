import { expect, it } from 'vitest';
import { dualAudio, unsure } from '@/features/language-verdict/fixtures';
import { makeSearch, release } from './fixtures';
import {
  formatAge,
  formatSize,
  isOverLimit,
  rejectedGroups,
  shortlistRows,
  topReleaseId,
} from './releases';

it('keeps the shortlist order, with the details of each release', () => {
  const rows = shortlistRows(makeSearch());
  expect(
    rows.map(({ name, score, indexerName, group }) => [name, score, indexerName, group]),
  ).toEqual([
    ['[Judas] Frieren - S01E06 [Dual-Audio]', 92, 'Nyaa', 'Judas'],
    ['[Yameii] Frieren - S01E06 [English Dub]', 85, 'Nyaa', 'Yameii'],
  ]);
  expect(rows.map(({ isTop }) => isTop)).toEqual([true, false]);
});

it("takes V2's pick as the top release, with its reason", () => {
  const search = makeSearch();
  const second = search.entries[1]?.releaseId;
  const picked = makeSearch({
    pick: {
      id: search.id as never,
      titleId: search.titleId,
      releaseId: second as never,
      reason: 'The dub you asked for',
      pickedBy: 'ai',
      createdAt: search.createdAt,
    },
  });
  expect(topReleaseId(picked)).toBe(second);
  const rows = shortlistRows(picked);
  expect(rows[1]).toMatchObject({
    isTop: true,
    pickReason: 'The dub you asked for',
    pickedBy: 'ai',
  });
  expect(rows[0]).toMatchObject({ isTop: false, pickReason: undefined });
});

it("carries each release's language verdict, from the release or else its shortlist entry", () => {
  const search = makeSearch();
  const [first, second] = search.releases;
  const [, entry] = search.entries;
  if (!first || !second || !entry) throw new Error('fixture');
  const judged = makeSearch({
    releases: [{ ...first, verdict: dualAudio, languageMatch: 'match' }, second],
    entries: [search.entries[0] ?? entry, { ...entry, verdict: unsure }],
  });
  const rows = shortlistRows(judged);
  expect(rows[0]).toMatchObject({ verdict: dualAudio, languageMatch: 'match' });
  expect(rows[1]).toMatchObject({ verdict: unsure, languageMatch: undefined });
});

it('prefers a release that meets every requirement when there is no pick', () => {
  const search = makeSearch();
  const [first, second] = search.entries;
  if (!first || !second) throw new Error('fixture');
  const entries = [{ ...first, meetsRequirements: false }, second];
  expect(topReleaseId(makeSearch({ entries }))).toBe(second.releaseId);
});

it('groups rejected releases by reason, in a fixed order', () => {
  const groups = rejectedGroups(makeSearch());
  expect(
    groups.map(({ label, rows }) => [label, rows.map((row) => row.rejection?.reason)]),
  ).toEqual([
    ['Too big', ['Bigger than 4 GB']],
    ['Wrong language', ['No English audio']],
  ]);
  expect(groups.flatMap(({ rows }) => rows).some((row) => row.isTop)).toBe(false);
});

it('formats sizes and ages', () => {
  expect(formatSize(900_000_000)).toBe('900 MB');
  expect(formatSize(23_500_000_000)).toBe('23.5 GB');
  expect(formatSize(512)).toBe('512 B');
  const now = Date.parse('2026-12-20T12:00:00Z');
  expect(formatAge('2026-12-20T11:30:00Z', now)).toBe('30 min');
  expect(formatAge('2026-12-20T07:00:00Z', now)).toBe('5 h');
  expect(formatAge('2026-12-17T12:00:00Z', now)).toBe('3 d');
  expect(formatAge('2026-06-20T12:00:00Z', now)).toBe('6 mo');
  expect(formatAge('2023-12-20T12:00:00Z', now)).toBe('3 y');
  expect(formatAge(undefined, now)).toBe('—');
});

it('knows when a release is over the size limit', () => {
  expect(isOverLimit({ sizeBytes: 5, maxSizeBytes: 4 })).toBe(true);
  expect(isOverLimit({ sizeBytes: 4, maxSizeBytes: 4 })).toBe(false);
  expect(isOverLimit({ sizeBytes: 5 })).toBe(false);
});

it("puts a music release's format and bitrate on its row", () => {
  const search = makeSearch({
    releases: [
      release(1, 'Artist - Album (2019) [FLAC 24-96]', {
        parsed: {
          ...release(1, 'x').parsed,
          music: {
            discography: false,
            format: 'flac',
            lossless: true,
            bitDepth: 24,
            sampleRateKhz: 96,
          },
        },
      }),
      release(2, 'Artist - Album (2019) [MP3 320]', {
        parsed: {
          ...release(2, 'x').parsed,
          music: { discography: false, format: 'mp3', lossless: false, bitrateKbps: 320 },
        },
      }),
    ],
  });
  const rows = shortlistRows(search);
  expect(rows.map(({ encoding, lossless }) => [encoding, lossless])).toEqual([
    ['FLAC · 24-bit/96 kHz', true],
    ['MP3 · 320 kbps', false],
  ]);
  // Video releases have none.
  expect(shortlistRows(makeSearch())[0]?.encoding).toBeUndefined();
});
