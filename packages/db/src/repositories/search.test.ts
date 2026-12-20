import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import { addGrabbedFilm, otherInfoHash, sighting, verdict } from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

describe('ShortlistRepository', () => {
  it('keeps what was offered, in order, and what was rejected', () => {
    const { title, release } = addGrabbedFilm(database);
    const other = database.releases.record({
      ...sighting,
      guid: 'other',
      infoHash: otherInfoHash,
    });
    const shortlist = database.shortlists.create({
      titleId: title.id,
      entries: [
        {
          releaseId: release.id,
          score: 12.5,
          reasons: ['1080p'],
          verdict,
          meetsRequirements: true,
        },
      ],
      rejected: [{ releaseId: other.id, code: 'too_big', reason: 'Too big' }],
    });
    expect(database.shortlists.get(shortlist.id)).toEqual(shortlist);
  });
});

describe('ReleasePickRepository', () => {
  it('lists the latest picks by who made them', () => {
    const { title, release, pick } = addGrabbedFilm(database);
    const add = (pickedBy: 'user' | 'ai') =>
      database.picks.create({
        titleId: title.id,
        releaseId: release.id,
        reason: 'Best match',
        pickedBy,
        confidence: 0.75,
        verdict,
      });
    const byAi = add('ai');
    const byUser = add('user');
    expect(database.picks.get(byAi.id)).toEqual(byAi);
    expect(database.picks.listRecent('ai', 10)).toEqual([byAi]);
    expect(database.picks.listRecent('user', 10)).toEqual([byUser, pick]);
    expect(database.picks.listRecent('user', 1)).toEqual([byUser]);
  });
});
