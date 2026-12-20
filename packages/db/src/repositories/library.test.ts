import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import { addGrabbedFilm, episode, film, series, verdict, without } from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

describe('MediaFileRepository', () => {
  const addSeriesFile = () => {
    const { id: titleId } = database.titles.create(series);
    const episodes = database.episodes.upsert(titleId, [episode(1), episode(2), episode(3)]);
    const episodeIds = episodes.map((item) => item.id);
    const file = database.files.create({
      titleId,
      episodeIds: episodeIds.slice(0, 2),
      path: '/series/Breaking Bad/S01E01-E02.mkv',
      sizeBytes: 5_000_000_000,
      quality: 'WEBDL-1080p',
      releaseGroup: 'GRP',
      verdict,
    });
    return { titleId, episodeIds, file };
  };

  it('stores one file for several episodes', () => {
    const { titleId, file } = addSeriesFile();
    expect(database.files.get(file.id)).toEqual(file);
    expect(database.files.findByPath(file.path)).toEqual(file);
    expect(database.files.listByTitle(titleId)).toEqual([file]);
  });

  it('gives its episodes in order', () => {
    const { titleId, episodeIds } = addSeriesFile();
    const file = database.files.create({
      titleId,
      episodeIds: episodeIds.toReversed(),
      path: '/series/pack.mkv',
      sizeBytes: 1,
    });
    expect(database.files.get(file.id)?.episodeIds).toEqual(episodeIds);
  });

  it('updates the path, verdict and episodes', () => {
    const { episodeIds, file } = addSeriesFile();
    const changed = database.files.update(file.id, {
      path: '/series/new.mkv',
      verdict: null,
      episodeIds: episodeIds.slice(2),
    });
    expect(changed).toEqual({
      ...without(file, 'verdict'),
      path: '/series/new.mkv',
      episodeIds: episodeIds.slice(2),
    });
    expect(database.files.get(file.id)).toEqual(changed);
  });

  it('drops a deleted episode and keeps the file', () => {
    const { episodeIds, file } = addSeriesFile();
    const [first, second] = episodeIds;
    if (!first) throw new Error('not added');
    database.episodes.delete(first);
    expect(database.files.get(file.id)?.episodeIds).toEqual([second]);
  });

  it('refuses a second record for one path', () => {
    const { titleId, file } = addSeriesFile();
    expect(() =>
      database.files.create({ titleId, episodeIds: [], path: file.path, sizeBytes: 1 }),
    ).toThrow();
  });

  it('deletes the record but not its episodes', () => {
    const { titleId, file } = addSeriesFile();
    expect(database.files.delete(file.id)).toBe(true);
    expect(database.files.get(file.id)).toBeUndefined();
    expect(database.episodes.listByTitle(titleId)).toHaveLength(3);
  });
});

describe('HistoryRepository', () => {
  it('lists the newest first, in pages, for all titles or one', () => {
    const { title, event } = addGrabbedFilm(database);
    const other = database.titles.create({ ...film, externalIds: { tmdb: '1' } });
    const add = (message: string) =>
      database.history.add({ titleId: other.id, type: 'imported', message });
    const second = add('second');
    const third = add('third');
    expect(database.history.list({ limit: 10 })).toEqual([third, second, event]);
    expect(database.history.list({ limit: 1, offset: 1 })).toEqual([second]);
    expect(database.history.list({ limit: 10, titleId: title.id })).toEqual([event]);
  });
});
