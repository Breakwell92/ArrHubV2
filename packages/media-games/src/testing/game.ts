import { TitleSchema } from '@arrhub/contracts';
import type { GamePlatform, LibraryItem, Title } from '@arrhub/contracts';

/** A library game for tests, with the rest filled in. Names are made up. */
export const gameItem = (
  title: Partial<Title> & Pick<Title, 'title'>,
  platform?: GamePlatform,
): LibraryItem => ({
  title: TitleSchema.parse({
    id: '0c6f2a8e-4d1b-4f3a-9b2e-7a5d1c3e9f10',
    mediaType: 'game',
    alternativeTitles: [],
    externalIds: { igdb: '1942' },
    monitored: true,
    waitForMatch: false,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...title,
  }),
  episodes: [],
  ...(platform !== undefined && { platform }),
});
