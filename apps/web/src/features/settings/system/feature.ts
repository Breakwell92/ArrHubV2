import { ActivityIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'system',
    label: 'System status',
    icon: ActivityIcon,
    order: 70,
    component: () => import('./SystemStatusSettings.vue'),
  },
});
