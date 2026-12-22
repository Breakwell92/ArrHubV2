import { MusicIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  routes: [
    {
      path: '/music',
      name: 'music',
      meta: { title: 'Music', access: 'member' },
      component: () => import('./MusicScreen.vue'),
    },
    {
      path: '/music/add',
      name: 'add-music',
      meta: { title: 'Add music', access: 'member' },
      component: () => import('./AddMusicScreen.vue'),
    },
    {
      // The screen sets the tab's title to the artist's name once it has it.
      path: '/music/artists/:artistId',
      name: 'music-artist',
      meta: { title: 'Artist', access: 'member' },
      component: () => import('./ArtistScreen.vue'),
      props: true,
    },
    {
      path: '/music/albums/:titleId',
      name: 'music-album',
      meta: { title: 'Album', access: 'member' },
      component: () => import('./AlbumScreen.vue'),
      props: true,
    },
  ],
  nav: {
    label: 'Music',
    icon: MusicIcon,
    to: '/music',
    access: 'member',
    order: 12,
    phone: 'more',
  },
});
