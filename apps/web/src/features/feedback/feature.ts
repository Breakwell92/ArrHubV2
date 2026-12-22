import { MessageSquareWarningIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/feedback',
      name: 'feedback',
      meta: { title: 'Feedback', access: 'member' },
      component: () => import('./FeedbackScreen.vue'),
    },
  ],
  nav: {
    label: 'Feedback',
    icon: MessageSquareWarningIcon,
    to: '/feedback',
    access: 'member',
    order: 78,
    phone: 'more',
  },
});
