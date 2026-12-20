import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import type { TitleId } from '@arrhub/contracts';
import { episode, missingTitleId, series, without } from '../testing/fixtures.js';

let database: Database;
let titleId: TitleId;
beforeEach(() => {
  database = openMemoryDatabase();
  titleId = database.titles.create(series).id;
});

const season = (seasonNumber: number) => ({ seasonNumber, monitored: true, episodeCount: 7 });

describe('SeasonRepository', () => {
  it('adds seasons and lists them by number', () => {
    const [second, specials] = database.seasons.upsert(titleId, [season(2), season(0)]);
    expect(database.seasons.listByTitle(titleId)).toEqual([specials, second]);
    expect(second && database.seasons.get(second.id)).toEqual(second);
  });

  it('refreshes a known season but keeps its id and monitored flag', () => {
    const [first] = database.seasons.upsert(titleId, [{ ...season(1), overview: 'Old' }]);
    if (!first) throw new Error('not added');
    database.seasons.setMonitored(first.id, false);
    const [again] = database.seasons.upsert(titleId, [{ ...season(1), episodeCount: 8 }]);
    expect(again).toMatchObject({ id: first.id, monitored: false, episodeCount: 8 });
    expect(again).not.toHaveProperty('overview');
    expect(database.seasons.listByTitle(titleId)).toEqual([again]);
  });

  it('refuses a title that does not exist', () => {
    expect(() => database.seasons.upsert(missingTitleId, [season(1)])).toThrow();
  });
});

describe('EpisodeRepository', () => {
  it('links episodes to their season, whichever is added first', () => {
    const [before] = database.episodes.upsert(titleId, [episode(1)]);
    expect(before).not.toHaveProperty('seasonId');
    const [added] = database.seasons.upsert(titleId, [season(1)]);
    const [, second] = database.episodes.upsert(titleId, [episode(1), episode(2)]);
    expect(second?.seasonId).toBe(added?.id);
    expect(database.episodes.listByTitle(titleId).map((item) => item.seasonId)).toEqual([
      added?.id,
      added?.id,
    ]);
  });

  it('keeps the episodes of a deleted season', () => {
    const [added] = database.seasons.upsert(titleId, [season(1)]);
    const [first] = database.episodes.upsert(titleId, [episode(1)]);
    if (!added || !first) throw new Error('not added');
    expect(database.seasons.delete(added.id)).toBe(true);
    expect(database.episodes.get(first.id)).toEqual(without(first, 'seasonId'));
  });

  it('refreshes a known episode but keeps its id and monitored flag', () => {
    const [first, second] = database.episodes.upsert(titleId, [episode(1), episode(2)]);
    if (!first || !second) throw new Error('not added');
    database.episodes.setMonitored([first.id], false);
    const [again] = database.episodes.upsert(titleId, [{ ...episode(1), title: 'Pilot' }]);
    expect(again).toMatchObject({ id: first.id, monitored: false, title: 'Pilot' });
    expect(database.episodes.listByTitle(titleId)).toEqual([again, second]);
  });

  it('lists by season and episode number', () => {
    database.episodes.upsert(titleId, [episode(1, 2), episode(10), episode(9)]);
    expect(
      database.episodes.listByTitle(titleId).map((item) => [item.seasonNumber, item.episodeNumber]),
    ).toEqual([
      [1, 9],
      [1, 10],
      [2, 1],
    ]);
  });

  it('lists every title by air date, with both ends included', () => {
    const other = database.titles.create({ ...series, externalIds: { tvdb: '1' } });
    database.episodes.upsert(titleId, [
      { ...episode(1), airDate: '2026-01-31' },
      { ...episode(2), airDate: '2026-02-28' },
      { ...episode(3), airDate: '2026-03-01' },
      episode(4),
    ]);
    database.episodes.upsert(other.id, [{ ...episode(1), airDate: '2026-02-01' }]);
    const dates = database.episodes
      .listByAirDate('2026-02-01', '2026-02-28')
      .map((item) => item.airDate);
    expect(dates).toEqual(['2026-02-01', '2026-02-28']);
  });

  it('deletes one episode', () => {
    const [first, second] = database.episodes.upsert(titleId, [episode(1), episode(2)]);
    expect(first && database.episodes.delete(first.id)).toBe(true);
    expect(database.episodes.listByTitle(titleId)).toEqual([second]);
  });
});
