import type { DiskSpace, SystemStatus } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** The server's version, uptime, checks and disks. */
export const useSystemStatusStore = defineStore('system-status', () => {
  const resource = useResource<SystemStatus>((signal) => api.system.status({ signal }));

  /** From the `disk_space` event. */
  const setDisks = (disks: DiskSpace[]) => {
    const data = resource.data.value;
    if (data) resource.set({ ...data, disks });
  };

  return { ...resource, setDisks };
});
