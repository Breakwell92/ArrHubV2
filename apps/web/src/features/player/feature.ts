import { defineFeature } from '@/app/feature';

/** The built-in player. The library links here; there is no menu entry. */
export default defineFeature({
  routes: [
    {
      // The screen sets the tab's title to the file's name.
      path: '/play/:fileId',
      name: 'play',
      meta: { title: 'Play', access: 'member' },
      component: () => import('./PlayerScreen.vue'),
      props: true,
    },
  ],
});
