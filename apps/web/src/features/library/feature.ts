import { LibraryIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/library',
      name: 'library',
      meta: { title: 'Library' },
      component: () => import('./LibraryScreen.vue'),
    },
  ],
  nav: { label: 'Library', icon: LibraryIcon, to: '/library', order: 10, phone: 'bar' },
});
