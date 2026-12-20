import type { DownloadClientConfig } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** The qBittorrent settings. The password never comes back, only whether one is saved. */
export const useDownloadClientStore = defineStore('download-client-settings', () =>
  useResource<DownloadClientConfig>((signal) => api.downloadClient.get({ signal })),
);
