import { CloudDownloadIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';
import { useUpdateBadge } from './badge';

export default defineFeature({
  settings: {
    path: 'updates',
    label: 'Updates',
    icon: CloudDownloadIcon,
    order: 72,
    useBadge: useUpdateBadge,
    component: () => import('./UpdateSettings.vue'),
  },
});
