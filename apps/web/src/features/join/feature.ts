import { defineFeature } from '@/app/feature';

// An invite's link is /join#<secret>. What follows the # never leaves the browser by itself.
export default defineFeature({
  publicRoutes: [
    {
      path: '/join',
      name: 'join',
      meta: { title: 'Join' },
      component: () => import('./JoinScreen.vue'),
    },
  ],
});
