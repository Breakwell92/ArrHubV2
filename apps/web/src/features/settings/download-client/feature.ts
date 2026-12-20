import { DownloadIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'download-client',
    label: 'Download client',
    icon: DownloadIcon,
    order: 20,
    component: () => import('./DownloadClientSettings.vue'),
  },
});
