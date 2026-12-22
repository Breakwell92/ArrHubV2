import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** Every artist in the library, by sort name, with how many of their albums are downloaded. */
export const useArtistsStore = defineStore('music-artists', () =>
  useResource((signal) => api.music.listArtists({ signal }), {
    refetchOn: ['grab', 'import_done'],
    isEmpty: ({ items }) => items.length === 0,
  }),
);

/** Every album in the library, by title. */
export const useAlbumsStore = defineStore('music-albums', () =>
  useResource(
    (signal) =>
      api.library.list({
        query: { mediaType: ['music'], sort: 'title', pageSize: 200 },
        signal,
      }),
    {
      refetchOn: ['grab', 'import_done'],
      isEmpty: ({ items }) => items.length === 0,
    },
  ),
);
