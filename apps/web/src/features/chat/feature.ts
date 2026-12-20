import { MessageSquareIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/chat',
      name: 'chat',
      meta: { title: 'AI chat' },
      component: () => import('./ChatScreen.vue'),
    },
  ],
  nav: { label: 'AI chat', icon: MessageSquareIcon, to: '/chat', order: 70, phone: 'more' },
});
