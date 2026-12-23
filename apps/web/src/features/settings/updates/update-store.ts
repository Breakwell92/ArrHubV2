import { defineStore } from 'pinia';
import { computed } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** Whether a newer release of ArrHub is out, and how installing it is going. */
export const useUpdateStore = defineStore('server-update', () => {
  const resource = useResource((signal) => api.system.update({ signal }), {
    refetchOn: ['update_available'],
  });

  const isInstalling = computed(() => {
    const state = resource.data.value?.install?.state;
    return state === 'waiting' || state === 'downloading' || state === 'installing';
  });

  const check = async () => {
    resource.set(await api.system.checkUpdate());
  };
  const install = async () => {
    resource.set(await api.system.installUpdate());
  };

  return { ...resource, isInstalling, check, install };
});
