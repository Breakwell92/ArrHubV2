import { InboxIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';
import { isAdmin } from '@/stores/session';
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
    access: 'member',
    order: 25,
    phone: 'more',
    // Only an admin has something to do about them.
    useBadge: () => {
      if (!isAdmin.value) return 0;
      const requests = useRequestsStore();
      requests.keepFresh();
      return () => requests.waiting.length;
    },
  },
});
