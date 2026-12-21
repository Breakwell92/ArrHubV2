// Disk space warnings for the media, download and data folders.
import { dirname } from 'node:path';
import type { DiskRole, DiskSpace, DownloadItem } from '@arrhub/contracts';

/** The warning when the settings don't set one. */
export const defaultDiskWarningGb = 20;

const bytesPerGb = 1024 ** 3;

/** The warning threshold in bytes, from the setting in GB. 0 means no warnings. */
export const diskWarningBytes = (settingGb: number | undefined): number =>
  Math.round((settingGb ?? defaultDiskWarningGb) * bytesPerGb);

/** Whether a disk is below the threshold. A disk that reports no size is never low. */
export const isLow = ({ freeBytes, totalBytes }: DiskSpace, thresholdBytes: number): boolean =>
  thresholdBytes > 0 && totalBytes > 0 && freeBytes < thresholdBytes;

/** Each disk with its `low` flag. */
export const markLow = <Disk extends DiskSpace>(
  disks: readonly Disk[],
  thresholdBytes: number,
): (Disk & { low: boolean })[] =>
  disks.map((disk) => ({ ...disk, low: isLow(disk, thresholdBytes) }));

/**
 * The folders ArrHub's downloads are saved in, as this server sees them: the folder each download's
 * own file or folder is in. ArrHub has no setting of its own for qBittorrent's save folder.
 */
export const downloadFolders = (items: readonly Pick<DownloadItem, 'downloadPath'>[]): string[] => [
  ...new Set(
    items.flatMap(({ downloadPath }) =>
      downloadPath === undefined ? [] : [dirname(downloadPath)],
    ),
  ),
];

export interface DiskFolders {
  media: readonly string[];
  downloads: readonly string[];
  data: readonly string[];
}

/** Each folder once, with what it is for. A media folder stays a media folder. */
export const foldersWithRoles = ({
  media,
  downloads,
  data,
}: DiskFolders): { path: string; role: DiskRole }[] => {
  const roles = new Map<string, DiskRole>();
  for (const [role, paths] of [
    ['media', media],
    ['downloads', downloads],
    ['data', data],
  ] as const) {
    for (const path of paths) if (!roles.has(path)) roles.set(path, role);
  }
  return [...roles].map(([path, role]) => ({ path, role }));
};

/** Such as 12.3 GB. */
export const formatBytes = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 || value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${String(rounded)} ${units[unit] ?? 'B'}`;
};

/** What a Needs attention item says about the low disks, or undefined when none is low. */
export const lowSpaceMessage = (
  disks: readonly (DiskSpace & { role?: DiskRole })[],
  thresholdBytes: number,
): string | undefined => {
  const low = disks.filter((disk) => isLow(disk, thresholdBytes));
  if (low.length === 0) return undefined;
  const each = low
    .map(({ path, freeBytes, role }) => {
      const what = role === undefined ? path : `${path} (${role})`;
      return `${what} has ${formatBytes(freeBytes)} free`;
    })
    .join('; ');
  return `Disk space is below ${formatBytes(thresholdBytes)}: ${each}. The cleanup suggestions show what could go.`;
};
