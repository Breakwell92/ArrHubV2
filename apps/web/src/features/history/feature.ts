import { defineFeature } from '@/app/feature';

/**
 * History sits under the queue, at /queue/history, so the Queue entry stays lit there. It has no
 * navigation entry of its own: the phone's bar is full, and the queue links to it.
 */
export default defineFeature({
  routes: [
    {
      path: '/queue/history',
      name: 'history',
      meta: { title: 'History' },
      component: () => import('./HistoryScreen.vue'),
    },
  ],
});
