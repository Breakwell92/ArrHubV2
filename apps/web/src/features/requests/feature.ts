import { InboxIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';
import { useRequestsStore } from './requests-store';

export default defineFeature({
  routes: [
    {
      path: '/requests',
      name: 'requests',
      meta: { title: 'Requests', access: 'member' },
      component: () => import('./RequestsScreen.vue'),
    },
  ],
  nav: {
    label: 'Requests',
    icon: InboxIcon,
    to: '/requests',
    order: 25,
    phone: 'more',
    useBadge: () => {
      const requests = useRequestsStore();
      requests.keepFresh();
      return () => requests.waiting.length;
    },
  },
});
