import type { DownloadItemStatus, ImportStatus, LanguageVerdict } from '@arrhub/contracts';
import { formatBytes } from '@/features/library/format';

export { formatBytes };

/** Such as 9.0 MB/s. */
export const formatSpeed = (bytesPerSecond: number): string => `${formatBytes(bytesPerSecond)}/s`;

/** Time left, such as 45 s, 4 min or 1 h 5 min. */
export const formatEta = (seconds: number): string => {
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `${String(Math.round(hours / 24))} days`;
  const rest = minutes % 60;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
};

/** Such as 35%. Rounded down, so 100% means done. */
export const formatPercent = (progress: number): string => `${String(Math.floor(progress * 100))}%`;

/** How long ago, such as just now, 5 min ago, 3 h ago or 2 days ago. */
export const formatAgo = (isoDateTime: string, now = Date.now()): string => {
  const seconds = Math.max(0, Math.round((now - Date.parse(isoDateTime)) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${String(days)} days ago`;
};

/** The date and time in full, for a tooltip. */
export const formatDateTime = (isoDateTime: string): string =>
  new Date(isoDateTime).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export type Tone = 'brand' | 'warning' | 'destructive' | 'muted';

export const downloadStatusDetails: Record<DownloadItemStatus, { label: string; tone: Tone }> = {
  queued: { label: 'Queued', tone: 'muted' },
  downloading: { label: 'Downloading', tone: 'brand' },
  seeding: { label: 'Seeding', tone: 'brand' },
  paused: { label: 'Paused', tone: 'muted' },
  stalled: { label: 'Stalled', tone: 'warning' },
  checking: { label: 'Checking files', tone: 'muted' },
  error: { label: 'Error', tone: 'destructive' },
  complete: { label: 'Downloaded', tone: 'brand' },
  imported: { label: 'Imported', tone: 'brand' },
};

export const importStatusDetails: Record<ImportStatus, { label: string; tone: Tone }> = {
  imported: { label: 'Imported', tone: 'brand' },
  skipped: { label: 'Not imported', tone: 'muted' },
  failed: { label: 'Import failed', tone: 'destructive' },
  duplicate: { label: 'Already in the library', tone: 'muted' },
  rejected: { label: 'Rejected by the language check', tone: 'destructive' },
};

export const toneText: Record<Tone, string> = {
  brand: 'text-brand',
  warning: 'text-warning',
  destructive: 'text-destructive',
  muted: 'text-muted-foreground',
};

export const toneFill: Record<Tone, string> = {
  brand: 'bg-primary',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
  muted: 'bg-faint-foreground',
};

/** The audio and subtitle languages a check found, such as "Audio en, ja · Subtitles en". */
export const describeVerdict = ({ audioLanguages, subtitleLanguages }: LanguageVerdict): string =>
  [
    audioLanguages.length > 0 && `Audio ${audioLanguages.join(', ')}`,
    subtitleLanguages.length > 0 && `Subtitles ${subtitleLanguages.join(', ')}`,
  ]
    .filter(Boolean)
    .join(' · ');
