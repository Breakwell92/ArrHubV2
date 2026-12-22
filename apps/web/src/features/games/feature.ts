import { Gamepad2Icon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/games',
      name: 'games',
      meta: { title: 'Games', access: 'member' },
      component: () => import('./GamesScreen.vue'),
    },
    {
      path: '/games/add',
      name: 'add-game',
      meta: { title: 'Add a game', access: 'member' },
      component: () => import('./AddGameScreen.vue'),
    },
    {
      // The screen sets the tab's title to the game's name once it has it.
      path: '/games/:titleId',
      name: 'game',
      meta: { title: 'Game', access: 'member' },
      component: () => import('./GameScreen.vue'),
      props: true,
    },
    {
      path: '/games/:titleId/search',
      name: 'game-search',
      meta: { title: 'Search', access: 'member' },
      component: () => import('./GameSearchScreen.vue'),
      props: true,
    },
  ],
  nav: {
    label: 'Games',
    icon: Gamepad2Icon,
    to: '/games',
    access: 'member',
    order: 13,
    phone: 'more',
  },
  settings: {
    path: 'game-categories',
    label: 'Game categories',
    icon: Gamepad2Icon,
    order: 15,
    component: () => import('./GameCategoriesSettings.vue'),
  },
});
