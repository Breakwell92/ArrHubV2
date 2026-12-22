import { CircleUserIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'account',
    label: 'Account',
    icon: CircleUserIcon,
    order: 61,
    access: 'member',
    component: () => import('./AccountSettings.vue'),
  },
});
