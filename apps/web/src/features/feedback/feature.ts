import { MessageSquareWarningIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/feedback',
      name: 'feedback',
      meta: { title: 'Feedback' },
      component: () => import('./FeedbackScreen.vue'),
    },
  ],
  nav: {
    label: 'Feedback',
    icon: MessageSquareWarningIcon,
    to: '/feedback',
    order: 78,
    phone: 'more',
  },
});
