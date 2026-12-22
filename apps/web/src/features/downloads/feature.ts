import { defineFeature } from '@/app/feature';

/** Saving files to this device. The library links here; there is no menu entry. */
export default defineFeature({
  routes: [
    {
      path: '/download/:fileId',
      name: 'download',
      meta: { title: 'Save to this device', access: 'member' },
      component: () => import('./DownloadScreen.vue'),
      props: true,
    },
    {
      path: '/download/seasons/:seasonId',
      name: 'download-season',
      meta: { title: 'Save a season', access: 'member' },
      component: () => import('./SeasonDownloadScreen.vue'),
      props: true,
    },
  ],
});
