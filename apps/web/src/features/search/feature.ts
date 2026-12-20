import { SearchIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/search',
      name: 'search',
      meta: { title: 'Search' },
      component: () => import('./SearchScreen.vue'),
    },
  ],
  nav: { label: 'Search', icon: SearchIcon, to: '/search', order: 30, phone: 'more' },
});
