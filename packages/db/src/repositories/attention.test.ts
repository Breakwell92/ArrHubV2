import { AttentionItemIdSchema } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import { addGrabbedFilm, missingTitleId, series, verdict } from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

describe('AttentionRepository', () => {
  it('returns every field it was given', () => {
    const { title, release, shortlist } = addGrabbedFilm(database);
    const input = {
      titleId: title.id,
      kind: 'low_confidence' as const,
      releaseId: release.id,
      shortlistId: shortlist.id,
      message: 'Not sure about the dub',
      confidence: 0.4,
      verdict,
      offers: shortlist.entries,
    };
    const item = database.attention.create(input);
    expect(item).toMatchObject({ ...input, resolved: false });
    expect(database.attention.get(item.id)).toEqual(item);
  });

  it('separates open items from resolved ones', () => {
    const { title, attention: first } = addGrabbedFilm(database);
    const other = database.titles.create(series);
    const second = database.attention.create({
      titleId: other.id,
      kind: 'approval_required',
      message: 'Pick one',
      offers: [],
    });
    expect(database.attention.listOpen()).toEqual([second, first]);
    expect(database.attention.listOpen(title.id)).toEqual([first]);
    expect(database.attention.countOpen()).toBe(2);

    const resolved = database.attention.resolve(first.id);
    expect(resolved).toMatchObject({ id: first.id, resolved: true });
    expect(database.attention.resolve(first.id)?.resolvedAt).toBe(resolved?.resolvedAt);
    expect(database.attention.listOpen()).toEqual([second]);
    expect(database.attention.listResolved().map((item) => item.id)).toEqual([first.id]);
    expect(database.attention.countOpen()).toBe(1);
  });

  it("keeps items about the server, and drops an indexer's along with it", () => {
    const indexer = database.indexers.create({
      name: 'Nyaa',
      kind: 'torznab',
      baseUrl: 'https://nyaa.example',
      enabled: true,
      priority: 1,
      minSeeders: 0,
      useFlareSolverr: false,
    });
    const disk = database.attention.create({
      kind: 'disk_space_low',
      message: '2 GB left',
      offers: [],
    });
    const failing = database.attention.create({
      kind: 'indexer_failing',
      indexerId: indexer.id,
      message: 'No answer for a day',
      offers: [],
    });
    expect(database.attention.listOpen()).toEqual([failing, disk]);
    database.indexers.delete(indexer.id);
    expect(database.attention.listOpen()).toEqual([disk]);
  });

  it('updates an item in place', () => {
    const { attention } = addGrabbedFilm(database);
    const updated = database.attention.update(attention.id, { message: 'Still wrong' });
    expect(updated).toMatchObject({ id: attention.id, message: 'Still wrong', resolved: false });
    expect(database.attention.listOpen()).toEqual([updated]);
    const missing = AttentionItemIdSchema.parse(missingTitleId);
    expect(database.attention.update(missing, { message: 'None' })).toBeUndefined();
    expect(database.attention.resolve(missing)).toBeUndefined();
  });
});
