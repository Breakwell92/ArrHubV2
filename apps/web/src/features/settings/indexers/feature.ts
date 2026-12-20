import { RadarIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'indexers',
    label: 'Indexers',
    icon: RadarIcon,
    order: 10,
    component: () => import('./IndexersSettings.vue'),
  },
});
