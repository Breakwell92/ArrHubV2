import type { DiskRole, DiskSpace } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import {
  diskWarningBytes,
  downloadFolders,
  foldersWithRoles,
  lowSpaceMessage,
  markLow,
} from '@arrhub/importer';
import type { AttentionList } from '@arrhub/search';
import type { Config } from '../../config/config.js';
import { readSettings } from '../settings/general.js';

export interface DiskWatch {
  /** The media, download and data folders, each once. The system status measures these. */
  folders(): { path: string; role: DiskRole }[];
  /** The warning threshold from the settings, in bytes. 0 when warnings are off. */
  thresholdBytes(): number;
  /** Each disk with its `low` flag and what its folder is for. */
  describe<Disk extends DiskSpace>(
    disks: readonly Disk[],
  ): (Disk & { low: boolean; role: DiskRole })[];
  /** Raises Needs attention when a disk is low, and resolves it once none is. */
  check(disks: readonly DiskSpace[]): void;
}

export const createDiskWatch = (
  config: Config,
  database: Database,
  attention: () => AttentionList,
): DiskWatch => {
  const thresholdBytes = () => diskWarningBytes(readSettings(database).diskSpaceWarningGb);

  const folders = () =>
    foldersWithRoles({
      media: [...config.mediaRoots, ...readSettings(database).mediaFolders.map(({ path }) => path)],
      downloads: downloadFolders(database.downloads.list()),
      data: [config.dataDir],
    });

  const describe = <Disk extends DiskSpace>(disks: readonly Disk[]) => {
    const roles = new Map(folders().map(({ path, role }) => [path, role]));
    return markLow(disks, thresholdBytes()).map((disk) => ({
      ...disk,
      role: roles.get(disk.path) ?? 'data',
    }));
  };

  // An open item that already says the same isn't announced again.
  const check = (disks: readonly DiskSpace[]) => {
    const list = attention();
    const message = lowSpaceMessage(describe(disks), thresholdBytes());
    const open = list.list({ resolved: false, kind: ['disk_space_low'] }).items;
    if (message === undefined) {
      for (const item of open) list.resolve(item.id);
      return;
    }
    if (open.some((item) => item.message === message)) return;
    list.raise({ kind: 'disk_space_low', message, offers: [] });
  };

  return { folders, thresholdBytes, describe, check };
};
