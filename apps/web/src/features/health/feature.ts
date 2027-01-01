import { HeartPulseIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/health',
      name: 'health',
      meta: { title: 'Health' },
      component: () => import('./HealthScreen.vue'),
    },
    {
      path: '/health/files',
      name: 'health-files',
      meta: { title: 'Oldest files' },
      component: () => import('./OldFilesScreen.vue'),
    },
  ],
  nav: { label: 'Health', icon: HeartPulseIcon, to: '/health', order: 75, phone: 'more' },
});
