import { BotIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'ai',
    label: 'AI',
    icon: BotIcon,
    order: 37,
    component: () => import('./AiSettings.vue'),
  },
});
