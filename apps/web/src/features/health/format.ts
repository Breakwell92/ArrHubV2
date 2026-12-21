import type { HealthDisk, IndexerHealthEntry } from '@arrhub/contracts';

export type HealthTone = 'good' | 'warning' | 'bad' | 'off';

export const toneDot: Record<HealthTone, string> = {
  good: 'bg-brand',
  warning: 'bg-warning',
  bad: 'bg-destructive',
  off: 'bg-muted-foreground',
};

const gibibyte = 1024 ** 3;

/** The warning threshold in the GB the settings use, to one decimal place. */
export const thresholdGb = (bytes: number): number => Math.round((bytes / gibibyte) * 10) / 10;

/** A share from 0 to 1 as a whole percentage, such as 95%. */
export const formatRate = (share: number): string => `${String(Math.round(share * 100))}%`;

/** A response time, such as 720 ms or 1.4 s. */
export const formatMs = (ms: number): string =>
  ms < 1000 ? `${String(ms)} ms` : `${String(Math.round(ms / 100) / 10)} s`;

/** A time of day, with the date when it isn't today. */
export const formatUntil = (isoDateTime: string, now = new Date()): string => {
  const until = new Date(isoDateTime);
  const time = until.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return until.toDateString() === now.toDateString()
    ? time
    : `${until.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
};

/** Until when searches skip an indexer, or nothing when they don't. A past time has ended. */
export const backoffEnds = (
  { backedOffUntil }: IndexerHealthEntry,
  now = Date.now(),
): string | undefined =>
  backedOffUntil !== undefined && Date.parse(backedOffUntil) > now ? backedOffUntil : undefined;

/** An indexer's state in a word, and how it looks. */
export const indexerState = (
  entry: IndexerHealthEntry,
  now = Date.now(),
): { tone: HealthTone; label: string } => {
  if (!entry.enabled) return { tone: 'off', label: 'Off' };
  if (backoffEnds(entry, now)) return { tone: 'bad', label: 'Backed off' };
  if (entry.status === 'failing') return { tone: 'bad', label: 'Failing' };
  if (entry.status === 'unknown') return { tone: 'off', label: 'Not tried yet' };
  return { tone: 'good', label: 'Healthy' };
};

/** The numbers under an indexer's name, such as "95% of 20 · 720 ms on average". */
export const indexerStats = (entry: IndexerHealthEntry): string => {
  if (entry.attempts === 0) return 'No searches or tests since ArrHub started';
  const parts = [
    entry.successRate === undefined
      ? `${String(entry.attempts)} tries`
      : `${formatRate(entry.successRate)} of ${String(entry.attempts)} succeeded`,
  ];
  if (entry.averageResponseMs !== undefined) {
    parts.push(`${formatMs(entry.averageResponseMs)} on average`);
  }
  return parts.join(' · ');
};

const roleLabels: Record<HealthDisk['role'], string> = {
  media: 'Media',
  downloads: 'Downloads',
  data: 'ArrHub data',
};

export const diskRole = (disk: HealthDisk): string => roleLabels[disk.role];

/** How full a disk is, from 0 to 1. */
export const usedShare = ({ freeBytes, totalBytes }: HealthDisk): number =>
  totalBytes === 0 ? 0 : (totalBytes - freeBytes) / totalBytes;
