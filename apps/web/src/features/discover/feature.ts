import { CompassIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/discover',
      name: 'discover',
      meta: { title: 'Discover' },
      component: () => import('./DiscoverScreen.vue'),
    },
  ],
  nav: { label: 'Discover', icon: CompassIcon, to: '/discover', order: 20, phone: 'bar' },
});
