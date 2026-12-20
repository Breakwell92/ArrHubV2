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
    {
      path: '/library/add',
      name: 'add-title',
      meta: { title: 'Add a title' },
      component: () => import('./AddTitleScreen.vue'),
    },
    {
      // The screen sets the tab's title to the title's name once it has it.
      path: '/library/:titleId',
      name: 'title',
      meta: { title: 'Library' },
      component: () => import('./TitleScreen.vue'),
      props: true,
    },
  ],
  nav: { label: 'Library', icon: LibraryIcon, to: '/library', order: 10, phone: 'bar' },
});
