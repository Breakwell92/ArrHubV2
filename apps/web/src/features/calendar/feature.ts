import { CalendarDaysIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/calendar',
      name: 'calendar',
      meta: { title: 'Calendar' },
      component: () => import('./CalendarScreen.vue'),
    },
  ],
  nav: { label: 'Calendar', icon: CalendarDaysIcon, to: '/calendar', order: 50, phone: 'more' },
});
