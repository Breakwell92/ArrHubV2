import { MessageSquareWarningIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'feedback',
    label: 'Feedback',
    icon: MessageSquareWarningIcon,
    order: 68,
    component: () => import('./FeedbackSettings.vue'),
  },
});
