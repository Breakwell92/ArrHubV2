import { DownloadIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/queue',
      name: 'queue',
      meta: { title: 'Queue' },
      component: () => import('./QueueScreen.vue'),
    },
  ],
  nav: { label: 'Queue', icon: DownloadIcon, to: '/queue', order: 40, phone: 'bar' },
});
