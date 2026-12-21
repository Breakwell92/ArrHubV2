import type { BackupInfo, BackupOverview, RestoreResult } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import type { BodyOf } from '../_shared/body';

export type { BackupInfo, BackupOverview, BackupSettings, RestoreResult } from '@arrhub/contracts';

/**
 * The backup schedule, the backups in its folder, and making or restoring one. A passphrase only
 * ever goes to the server in a request, and nothing here keeps it.
 */
export const useBackupStore = defineStore('backup-settings', () => {
  const resource = useResource<BackupOverview>((signal) => api.backup.get({ signal }));

  const update = async (body: BodyOf<typeof api.backup.updateSettings>) => {
    const saved = await api.backup.updateSettings({ body });
    resource.set(saved);
    return saved;
  };

  const backUpNow = async (passphrase?: string): Promise<BackupInfo> => {
    const made = await api.backup.create({ body: passphrase ? { passphrase } : {} });
    void resource.refresh();
    return made;
  };

  const restore = async (name: string, passphrase?: string): Promise<RestoreResult> => {
    const result = await api.backup.restore({
      params: { name },
      body: passphrase ? { passphrase } : {},
    });
    const data = resource.data.value;
    if (data) resource.set({ ...data, restorePending: true });
    return result;
  };

  return { ...resource, update, backUpNow, restore };
});
