import type { Episode, MediaType, TitleStatus } from '@arrhub/contracts';

/** The media types this screen shows. Music and games come with their own ticket. */
export const libraryMediaTypes = ['film', 'series', 'anime'] as const satisfies MediaType[];
export type LibraryMediaType = (typeof libraryMediaTypes)[number];

export const mediaTypeLabels: Record<MediaType, string> = {
  film: 'Film',
  series: 'Series',
  anime: 'Anime',
  music: 'Music',
  game: 'Game',
};

export const titleStatuses = ['wanted', 'missing', 'downloaded'] as const satisfies TitleStatus[];

export const statusDetails: Record<TitleStatus, { label: string; description: string }> = {
  downloaded: { label: 'Downloaded', description: 'There is a file for everything that is out.' },
  wanted: { label: 'Wanted', description: 'Something is missing, and ArrHub is looking for it.' },
  missing: { label: 'Missing', description: 'Something is missing, and nothing is monitored.' },
};

const units = ['B', 'KB', 'MB', 'GB', 'TB'];

/** Bytes as people read them, such as 1.4 GB. */
export const formatBytes = (bytes: number): string => {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit] ?? 'B'}`;
};

/** Such as S01E04. */
export const episodeCode = ({ seasonNumber, episodeNumber }: Episode): string =>
  `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;

/** A date such as 14 Mar 2025, without the time zone moving it a day. */
export const formatDate = (isoDate: string): string =>
  new Date(`${isoDate.slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** The last part of a path, which is the file's name. */
export const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

const pad = (value: number) => String(value).padStart(2, '0');

/** Today in the browser's time zone, as YYYY-MM-DD. */
export const today = (now = new Date()): string =>
  `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
