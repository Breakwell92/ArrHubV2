import { EpisodeSchema, TitleSchema } from '@arrhub/contracts';
import type { Episode, LibraryItem, Title } from '@arrhub/contracts';

const titleId = '7a2e4d9f-3c5b-4d2f-8b8e-1f6c9a3d2b02';
const at = '2026-12-20T10:00:00.000Z';

/** An episode for tests, numbered as anime is: the absolute number is the episode's by default. */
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
    absoluteNumber: episodeNumber,
    monitored: true,
    createdAt: at,
    updatedAt: at,
    ...rest,
  });

/** Episodes 1 to `count` of one season, with absolute numbers from `offset + 1`. */
export const episodes = (count: number, seasonNumber = 1, offset = 0): Episode[] =>
  Array.from({ length: count }, (_, index) =>
    episode(seasonNumber, index + 1, { absoluteNumber: offset + index + 1 }),
  );

/** A library anime for tests, with the rest filled in. */
export const animeItem = (
  title: Partial<Title> & Pick<Title, 'title'>,
  list: readonly Episode[] = [],
): LibraryItem => ({
  title: TitleSchema.parse({
    id: titleId,
    mediaType: 'anime',
    alternativeTitles: [],
    externalIds: { anilist: '154587' },
    monitored: true,
    waitForMatch: false,
    createdAt: at,
    updatedAt: at,
    ...title,
  }),
  episodes: list,
});
