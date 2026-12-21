import type { LibraryTitle, WantedGamePlatform } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

export type GameEntry = LibraryTitle & { platforms: WantedGamePlatform[] };

/**
 * Every game in the library, by title, with the platforms each is wanted on. The library's list
 * doesn't carry platforms, so each game's details are read too, a few at a time.
 */
export const useGamesStore = defineStore('games', () =>
  useResource(
    async (signal): Promise<GameEntry[]> => {
      const { items } = await api.library.list({
        query: { mediaType: ['game'], sort: 'title', pageSize: 200 },
        signal,
      });
      const platforms = new Map<string, WantedGamePlatform[]>();
      for (let start = 0; start < items.length; start += 6) {
        const details = await Promise.all(
          items
            .slice(start, start + 6)
            .map(({ id }) => api.library.get({ params: { titleId: id }, signal })),
        );
        for (const detail of details) platforms.set(detail.id, detail.platforms ?? []);
      }
      return items.map((game) => ({ ...game, platforms: platforms.get(game.id) ?? [] }));
    },
    {
      refetchOn: ['grab', 'import_done'],
      isEmpty: (games) => games.length === 0,
    },
  ),
);
