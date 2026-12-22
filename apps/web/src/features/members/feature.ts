import { UsersIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'people',
    label: 'People',
    icon: UsersIcon,
    order: 64,
    component: () => import('./PeopleSettings.vue'),
  },
});
