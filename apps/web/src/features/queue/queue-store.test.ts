import { expect, it } from 'vitest';
import { downloadId, importResult, queueItem } from './fixtures';
import { applyImport, applyProgress } from './queue-store';

const page = { items: [queueItem(2), queueItem(1)], total: 2 };

it('changes only the downloads an event names', () => {
  const moved = queueItem(1, { progress: 0.5, downloadedBytes: 1_000_000_000 });
  const next = applyProgress(page, { items: [moved], removed: [] });
  expect(next.items.map((item) => item.progress)).toEqual([0.25, 0.5]);
  expect(next.items[0]).toBe(page.items[0]);
  expect(next.total).toBe(2);
});

it('adds a new download by its age, and drops one that left', () => {
  const next = applyProgress(page, { items: [queueItem(3)], removed: [downloadId(2)] });
  expect(next.items.map((item) => item.id)).toEqual([downloadId(3), downloadId(1)]);
  expect(next.total).toBe(2);
});

it('keeps the import result when an update leaves it out', () => {
  const item = queueItem(1, { status: 'imported' });
  const withResult = { items: [{ ...item, importResult: importResult(item) }], total: 1 };
  const next = applyProgress(withResult, { items: [item], removed: [] });
  expect(next.items[0]?.importResult?.status).toBe('imported');
});

it('records an import on its download', () => {
  const item = page.items[1];
  if (!item) throw new Error('no item');
  const result = importResult(item, { status: 'failed', files: [], error: 'Disk full' });
  expect(applyImport(page, result).items[1]?.importResult).toEqual(result);
  const other = importResult(queueItem(9));
  expect(applyImport(page, other)).toBe(page);
});
