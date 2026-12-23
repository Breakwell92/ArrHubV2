import type { HistoryEntry } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import { historyEntry, releaseId, titleId, uuid } from '@/features/queue/fixtures';
import { toHistoryRows } from './rows';

const of = (
  number: number,
  release: number | undefined,
  type: HistoryEntry['type'],
  message = 'Something',
): HistoryEntry => ({
  ...historyEntry(number, type, message),
  titleId: titleId(1),
  ...(release && { releaseId: releaseId(release) }),
});

const labels = (entries: HistoryEntry[]) =>
  toHistoryRows(entries).map(({ steps }) => steps.map(({ label }) => label));

it('joins the entries of one release, oldest first', () => {
  const entries = [
    of(4, 2, 'imported'),
    of(3, 1, 'blocklisted'),
    of(2, 2, 'language_check_passed'),
    of(1, 1, 'language_check_failed'),
  ];
  expect(labels(entries)).toEqual([
    ['Language check passed', 'Imported'],
    ['Language check failed', 'Blocklisted'],
  ]);
  expect(toHistoryRows(entries).map(({ latest }) => latest.id)).toEqual([
    entries[0]?.id,
    entries[1]?.id,
  ]);
});

it('joins by grab without a release, and leaves an entry with neither alone', () => {
  const grabId = uuid(6, 1) as NonNullable<HistoryEntry['grabId']>;
  expect(
    labels([
      of(4, undefined, 'file_deleted'),
      of(3, undefined, 'file_deleted'),
      { ...of(2, undefined, 'imported'), grabId },
      { ...of(1, undefined, 'language_check_passed'), grabId },
    ]),
  ).toEqual([['File deleted'], ['File deleted'], ['Language check passed', 'Imported']]);
});

it('counts a kind that happened again once, and offers a search only when the last failed', () => {
  const failed = [of(2, 1, 'import_failed'), of(1, 1, 'import_failed')];
  expect(labels(failed)).toEqual([['Import failed']]);
  expect(toHistoryRows(failed)[0]?.searchable).toBe(true);
  const worked = [of(3, 1, 'imported'), ...failed];
  expect(labels(worked)).toEqual([['Import failed', 'Imported']]);
  expect(toHistoryRows(worked)[0]?.searchable).toBe(false);
});

it.each([
  ['Imported 1 file from Severance.S02E04.1080p.WEB.H264-GRP', 'S02E04'],
  ['show s01e01-e02 720p: Audio en', 'S01E01-E02'],
  ['Show.S03.COMPLETE.1080p', 'S03'],
  ['Show.S01E05.1080p', 'S01E05'],
  ['Show S01E05-1080p', 'S01E05'],
  ['Dune.Part.Two.2024.2160p.DTS5.1', undefined],
])('finds the episode in %s', (message, episode) => {
  expect(toHistoryRows([of(1, 1, 'imported', message)])[0]?.episode).toBe(episode);
});
