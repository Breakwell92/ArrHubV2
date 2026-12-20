import { TitleSchema } from '@arrhub/contracts';
import type { LibraryItem, Title } from '@arrhub/contracts';

/** A library film for tests, with the rest filled in. */
export const filmItem = (title: Partial<Title> & Pick<Title, 'title'>): LibraryItem => ({
  title: TitleSchema.parse({
    id: '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90',
    mediaType: 'film',
    alternativeTitles: [],
    externalIds: { tmdb: '603' },
    monitored: true,
    waitForMatch: false,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...title,
  }),
  episodes: [],
});
