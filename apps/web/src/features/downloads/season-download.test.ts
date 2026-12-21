import type { FileLinks, MediaFileId } from '@arrhub/contracts';
import { flushPromises } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { useSeasonDownload } from './season-download';

const later = new Date(Date.now() + 6 * 3_600_000).toISOString();
const earlier = new Date(Date.now() - 1000).toISOString();

const file = (number: number, expiresAt = later): FileLinks => ({
  id: `file-${String(number)}` as MediaFileId,
  episodeIds: [],
  sizeBytes: 1000,
  fileName: `Show S01E0${String(number)}.mkv`,
  streamUrl: `/api/files/${String(number)}/stream?signature=a`,
  downloadUrl: `/api/files/${String(number)}/download?signature=a`,
  expiresAt,
});

const setUp = (load: () => Promise<FileLinks[]>, gapMs = 0) => {
  const save = vi.fn<(links: FileLinks) => void>();
  const scope = effectScope();
  const season = scope.run(() => useSeasonDownload({ load, storageKey: 'season-1', save, gapMs }));
  if (!season) throw new Error('no scope');
  return { season, save, scope };
};

beforeEach(() => {
  localStorage.clear();
});

it('starts each file in episode order, and counts them', async () => {
  const { season, save } = setUp(() => Promise.resolve([file(1), file(2), file(3)]));
  await season.refresh();
  expect(season.total.value).toBe(3);
  await season.start();
  expect(save.mock.calls.map(([links]) => links.fileName)).toEqual([
    'Show S01E01.mkv',
    'Show S01E02.mkv',
    'Show S01E03.mkv',
  ]);
  expect(season.startedCount.value).toBe(3);
  expect(season.done.value).toBe(true);
  expect(season.running.value).toBe(false);
});

it('pauses between files, and stops when asked', async () => {
  vi.useFakeTimers();
  try {
    const { season, save } = setUp(() => Promise.resolve([file(1), file(2), file(3)]), 3000);
    await season.refresh();
    const run = season.start();
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(save).toHaveBeenCalledTimes(2);
    season.stop();
    await run;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(season.remaining.value.map(({ id }) => id)).toEqual(['file-3']);
  } finally {
    vi.useRealTimers();
  }
});

it('remembers what was started, so coming back carries on', async () => {
  const load = () => Promise.resolve([file(1), file(2)]);
  const first = setUp(load);
  await first.season.refresh();
  await first.season.saveOne('file-1' as MediaFileId);
  first.scope.stop();

  const second = setUp(load);
  await second.season.refresh();
  expect(second.season.startedCount.value).toBe(1);
  await second.season.start();
  expect(second.save.mock.calls.map(([links]) => links.id)).toEqual(['file-2']);

  second.season.reset();
  expect(second.season.startedCount.value).toBe(0);
  expect(localStorage.getItem('season-1')).toBeNull();
});

it('asks for new links when they have run out', async () => {
  const load = vi
    .fn<() => Promise<FileLinks[]>>()
    .mockResolvedValueOnce([file(1, earlier)])
    .mockResolvedValue([file(1)]);
  const { season, save } = setUp(load);
  await season.refresh();
  await season.start();
  expect(load).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0]?.[0].expiresAt).toBe(later);
});

it('stops with the reason when the connection drops, and carries on after', async () => {
  const load = vi
    .fn<() => Promise<FileLinks[]>>()
    .mockResolvedValueOnce([file(1), file(2, earlier)])
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValue([file(1), file(2)]);
  const { season, save } = setUp(load);
  await season.refresh();
  await season.start();
  expect(season.error.value).toBe('Failed to fetch');
  expect(season.startedCount.value).toBe(1);
  await season.start();
  expect(season.error.value).toBeUndefined();
  expect(save).toHaveBeenCalledTimes(2);
  expect(season.done.value).toBe(true);
});
