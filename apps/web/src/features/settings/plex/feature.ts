import { TvIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'plex',
    label: 'Plex',
    icon: TvIcon,
    order: 45,
    component: () => import('./PlexSettings.vue'),
  },
});
