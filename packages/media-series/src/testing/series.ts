import { EpisodeSchema, TitleSchema } from '@arrhub/contracts';
import type { Episode, LibraryItem, Title } from '@arrhub/contracts';

const titleId = '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a91';
const at = '2026-12-20T10:00:00.000Z';

/** An episode for tests. Its id comes from its numbers. */
export const episode = (
  seasonNumber: number,
  episodeNumber: number,
  rest: Partial<Episode> = {},
): Episode =>
  EpisodeSchema.parse({
    id: `00000000-0000-4000-8000-${String(seasonNumber).padStart(4, '0')}${String(episodeNumber).padStart(8, '0')}`,
    titleId,
    seasonNumber,
    episodeNumber,
    monitored: true,
    createdAt: at,
    updatedAt: at,
    ...rest,
  });

/** A library series for tests, with the rest filled in. */
export const seriesItem = (
  title: Partial<Title> & Pick<Title, 'title'>,
  episodes: readonly Episode[] = [],
): LibraryItem => ({
  title: TitleSchema.parse({
    id: titleId,
    mediaType: 'series',
    alternativeTitles: [],
    externalIds: { tmdb: '95396' },
    monitored: true,
    waitForMatch: false,
    createdAt: at,
    updatedAt: at,
    ...title,
  }),
  episodes,
});
