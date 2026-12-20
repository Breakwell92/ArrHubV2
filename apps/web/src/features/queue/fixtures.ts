import type {
  GrabSummary,
  HistoryEntry,
  ImportResult,
  LanguageVerdict,
  QueueItem,
} from '@arrhub/contracts';

/** Test data for the queue and history screens' tests. */
export const uuid = (kind: number, number: number) =>
  `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const titleId = (number: number) => uuid(1, number) as QueueItem['titleId'];
export const downloadId = (number: number) => uuid(5, number) as QueueItem['id'];
export const releaseId = (number: number) => uuid(4, number) as QueueItem['releaseId'];
const gigabyte = 1_000_000_000;

export const queueItem = (number: number, overrides: Partial<QueueItem> = {}): QueueItem => ({
  id: downloadId(number),
  grabId: uuid(6, number) as QueueItem['grabId'],
  titleId: titleId(number),
  titleName: `Title ${String(number)}`,
  releaseId: releaseId(number),
  infoHash: 'a'.repeat(39) + String(number % 10),
  torrentName: `Release.${String(number)}.1080p-GRP`,
  sizeBytes: 2 * gigabyte,
  downloadedBytes: 0.5 * gigabyte,
  progress: 0.25,
  status: 'downloading',
  downloadBytesPerSecond: 5_000_000,
  etaSeconds: 300,
  createdAt: `2026-12-20T10:${String(number).padStart(2, '0')}:00.000Z`,
  updatedAt: `2026-12-20T10:${String(number).padStart(2, '0')}:00.000Z`,
  ...overrides,
});

export const verdict = (audio: string[]): LanguageVerdict => ({
  audioLanguages: audio as LanguageVerdict['audioLanguages'],
  subtitleLanguages: [],
  confidence: 0.95,
  decidingStage: 'downloaded_file_check',
  reasons: [],
  signals: [],
  checkedAt: '2026-12-20T11:00:00.000Z',
});

export const importResult = (
  item: QueueItem,
  overrides: Partial<ImportResult> = {},
): ImportResult => ({
  id: uuid(7, 1) as ImportResult['id'],
  downloadItemId: item.id,
  titleId: item.titleId,
  status: 'imported',
  files: [{ sourcePath: '/d/a.mkv', destinationPath: '/m/a.mkv', sizeBytes: item.sizeBytes }],
  createdAt: '2026-12-20T11:00:00.000Z',
  ...overrides,
});

export const historyEntry = (
  number: number,
  type: HistoryEntry['type'],
  message: string,
): HistoryEntry => ({
  id: uuid(8, number) as HistoryEntry['id'],
  type,
  titleId: titleId(number),
  titleName: `Title ${String(number)}`,
  message,
  createdAt: '2026-12-20T09:00:00.000Z',
});

export const grabSummary = (): GrabSummary => ({
  id: uuid(6, 1) as GrabSummary['id'],
  titleId: titleId(1),
  releaseId: releaseId(1),
  status: 'sent',
  createdAt: '2026-12-20T09:00:00.000Z',
  updatedAt: '2026-12-20T09:00:00.000Z',
});
