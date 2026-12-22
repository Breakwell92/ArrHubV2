import { CompassIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/discover',
      name: 'discover',
      meta: { title: 'Discover', access: 'member' },
      component: () => import('./DiscoverScreen.vue'),
    },
    {
      // The screens set the tab's title to the name once they have it.
      path: '/discover/title/:provider(tmdb|anilist)/:mediaType(film|series|anime)/:id(\\d+)',
      name: 'discover-title',
      meta: { title: 'Discover', access: 'member' },
      component: () => import('./DiscoverTitleScreen.vue'),
      props: true,
    },
    {
      path: '/discover/person/:provider(tmdb|anilist)/:id(\\d+)',
      name: 'discover-person',
      meta: { title: 'Discover', access: 'member' },
      component: () => import('./DiscoverPersonScreen.vue'),
      props: true,
    },
  ],
  nav: {
    label: 'Discover',
    icon: CompassIcon,
    to: '/discover',
    access: 'member',
    order: 20,
    phone: 'bar',
  },
});
