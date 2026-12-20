import type { HistoryEventType } from '@arrhub/contracts';
import type { Tone } from '@/features/queue/format';

/** The filters the screen offers, each a group of event types. All shows every type. */
export const historyFilters = {
  grabbed: { label: 'Grabbed', types: ['grabbed'] },
  imported: { label: 'Imported', types: ['imported', 'language_check_passed'] },
  failed: {
    label: 'Failed',
    types: ['grab_failed', 'download_failed', 'import_failed', 'language_check_failed'],
  },
  blocklisted: { label: 'Blocklisted', types: ['blocklisted'] },
} as const satisfies Record<string, { label: string; types: HistoryEventType[] }>;

export type HistoryFilter = keyof typeof historyFilters;
export const historyFilterKeys = Object.keys(historyFilters) as HistoryFilter[];

export const historyTypeDetails: Record<HistoryEventType, { label: string; tone: Tone }> = {
  grabbed: { label: 'Grabbed', tone: 'brand' },
  grab_failed: { label: 'Grab failed', tone: 'destructive' },
  download_failed: { label: 'Download failed', tone: 'destructive' },
  imported: { label: 'Imported', tone: 'brand' },
  import_failed: { label: 'Import failed', tone: 'destructive' },
  language_check_passed: { label: 'Language check passed', tone: 'brand' },
  language_check_failed: { label: 'Language check failed', tone: 'destructive' },
  blocklisted: { label: 'Blocklisted', tone: 'warning' },
  file_deleted: { label: 'File deleted', tone: 'muted' },
};

/** Types after which searching again is the next thing to try. */
export const failedTypes = new Set<HistoryEventType>([
  ...historyFilters.failed.types,
  'blocklisted',
]);
