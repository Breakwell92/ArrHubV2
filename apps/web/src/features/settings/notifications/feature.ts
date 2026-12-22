import { BellIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'notifications',
    label: 'Notifications',
    icon: BellIcon,
    order: 62,
    access: 'member',
    component: () => import('./NotificationsSettings.vue'),
  },
});
