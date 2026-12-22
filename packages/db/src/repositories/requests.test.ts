import type { TitleId } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});
const add = (name: string) =>
  database.members.create({ name, role: 'member', canDownload: true }).id;
const alien = { mediaType: 'film', externalIds: { tmdb: '348' }, title: 'Alien' } as const;
const addTitle = (): TitleId =>
  database.titles.create({
    ...alien,
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
  }).id;

describe('TitleRequestRepository', () => {
  it("lists one person's or everyone's, and answers a request once", () => {
    const { titleRequests } = database;
    const sam = add('Sam');
    const request = titleRequests.create(sam, { ...alien, year: 1979 });
    titleRequests.create(add('Alex'), alien);
    expect(titleRequests.list()).toHaveLength(2);
    expect(titleRequests.list({ memberId: sam })).toEqual([request]);
    expect(request).toMatchObject({ status: 'waiting', year: 1979, member: { name: 'Sam' } });
    if (!request) return;

    const titleId = addTitle();
    expect(titleRequests.decide(request.id, 'approved', titleId)).toMatchObject({
      status: 'approved',
      titleId,
    });
    expect(titleRequests.decide(request.id, 'declined')).toBeUndefined();
    expect(titleRequests.askersOf(titleId)).toEqual([sam]);
  });

  it('forgets the title when it leaves the library, and the request with its member', () => {
    const { titleRequests, titles, members } = database;
    const sam = add('Sam');
    const id = titleRequests.create(sam, alien)?.id;
    if (!id) throw new Error('no request');
    const titleId = addTitle();
    titleRequests.decide(id, 'approved', titleId);
    titles.delete(titleId);
    expect(titleRequests.get(id)).not.toHaveProperty('titleId');
    members.remove(sam);
    expect(titleRequests.list()).toEqual([]);
  });
});
