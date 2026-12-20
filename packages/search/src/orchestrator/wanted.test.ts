import { EpisodeSchema, SeasonIdSchema, TitleSchema } from '@arrhub/contracts';
import type { Episode, LibraryItem } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { wantedTargets } from './wanted.js';

const at = '2026-12-01T00:00:00.000Z';
const titleId = '10000000-0000-4000-8000-000000000001';
const seasonOne = SeasonIdSchema.parse('20000000-0000-4000-8000-000000000001');
const seasonTwo = SeasonIdSchema.parse('20000000-0000-4000-8000-000000000002');

const title = (mediaType: 'film' | 'series', monitored = true) =>
  TitleSchema.parse({
    id: titleId,
    mediaType,
    title: 'Show',
    alternativeTitles: [],
    externalIds: { tvdb: '1' },
    monitored,
    waitForMatch: false,
    createdAt: at,
    updatedAt: at,
  });

const episode = (season: number, number: number, airDate?: string): Episode =>
  EpisodeSchema.parse({
    id: `30000000-0000-4000-8000-0000000${String(season)}00${String(number).padStart(2, '0')}`,
    titleId,
    seasonId: season === 1 ? seasonOne : seasonTwo,
    seasonNumber: season,
    episodeNumber: number,
    ...(airDate && { airDate }),
    monitored: true,
    createdAt: at,
    updatedAt: at,
  });

const today = '2026-12-20';

describe('wantedTargets', () => {
  it('wants a monitored film with no file', () => {
    const film: LibraryItem = { title: title('film'), episodes: [] };
    expect(wantedTargets(film, [], today)).toEqual([{ titleId }]);
    expect(wantedTargets(film, [{ episodeIds: [] }], today)).toEqual([]);
    expect(wantedTargets({ ...film, title: title('film', false) }, [], today)).toEqual([]);
  });

  it('wants a whole missing season as one, and the rest episode by episode', () => {
    const one = [episode(1, 1, '2026-01-01'), episode(1, 2, '2026-01-08')];
    const two = [episode(2, 1, '2026-12-01'), episode(2, 2, '2026-12-08'), episode(2, 3)];
    const item: LibraryItem = { title: title('series'), episodes: [...one, ...two] };
    const [first, second] = two;
    expect(wantedTargets(item, [], today)).toEqual([
      { titleId, seasonId: seasonOne },
      { titleId, episodeId: first?.id },
      { titleId, episodeId: second?.id },
    ]);
    // With one episode of season 1 at hand, the other is searched alone.
    const have = [{ episodeIds: [one[0]?.id ?? ''] }] as { episodeIds: Episode['id'][] }[];
    expect(wantedTargets(item, have, today)[0]).toEqual({ titleId, episodeId: one[1]?.id });
  });
});
