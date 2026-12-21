import { BellIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';
import { useAttentionCountStore } from './count-store';

export default defineFeature({
  routes: [
    {
      path: '/attention',
      name: 'attention',
      meta: { title: 'Needs attention' },
      component: () => import('./AttentionScreen.vue'),
    },
  ],
  nav: {
    label: 'Needs attention',
    shortLabel: 'Attention',
    icon: BellIcon,
    to: '/attention',
    order: 60,
    phone: 'more',
    useBadge: () => {
      const count = useAttentionCountStore();
      count.keepFresh();
      return () => count.data ?? 0;
    },
  },
});
