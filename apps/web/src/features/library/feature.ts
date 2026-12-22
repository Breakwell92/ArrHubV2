import type { LocationQuery } from 'vue-router';
import { defineFeature } from '@/app/feature';
import { openTitleSection } from './open-title';
import { mediaSections, sectionById } from './sections';

/** Where an old /library address leads, such as an installed app's or a bookmark's. */
const oldLibrary = ({ query }: { query: LocationQuery }) => ({
  path: sectionById(query['type'] === 'series' || query['type'] === 'anime' ? 'tv' : 'films').path,
  query: query['q'] ? { q: query['q'] } : {},
});

export default defineFeature({
  routes: [
    ...mediaSections.flatMap(({ id, path, label, addLabel }) => [
      {
        path,
        name: `library-${id}`,
        meta: { title: label, access: 'member' as const },
        component: () => import('./LibraryScreen.vue'),
        props: { section: id },
      },
      {
        path: `${path}/add`,
        name: `add-${id}`,
        meta: { title: addLabel, access: 'member' as const },
        component: () => import('./AddTitleScreen.vue'),
        props: { section: id },
      },
    ]),
    { path: '/library', name: 'library', redirect: oldLibrary },
    {
      // Any type of title, for Discover.
      path: '/library/add',
      name: 'add-title',
      meta: { title: 'Add a title', access: 'member' },
      component: () => import('./AddTitleScreen.vue'),
    },
    {
      // The same address for every title, as links to it rarely know its section. The screen sets
      // the tab's title to the title's name once it has it.
      path: '/library/:titleId',
      name: 'title',
      meta: { title: 'Library', access: 'member' },
      component: () => import('./TitleScreen.vue'),
      props: true,
    },
  ],
  nav: mediaSections.map(({ id, label, icon, path }, index) => ({
    label,
    icon,
    to: path,
    access: 'member' as const,
    order: 10 + index,
    phone: 'bar' as const,
    useActive: () => () => openTitleSection.value === id,
  })),
});
