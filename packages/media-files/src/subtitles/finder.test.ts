import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SubtitleQuery, SubtitleResult } from './client.js';
import { describedQuery, SubtitleFinder } from './finder.js';
import type { SubtitleTarget } from './finder.js';

let folder: string;
let video: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-finder-'));
  video = join(folder, 'Movie (2020).mkv');
  await writeFile(video, 'video');
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const result = (id: number, attributes: Partial<SubtitleResult['attributes']> = {}) => ({
  id: String(id),
  attributes: { language: 'en', files: [{ file_id: id * 10 }], ...attributes },
});

const fakeClient = (answers: { byHash?: SubtitleResult[]; byQuery?: SubtitleResult[] }) => {
  const searches: SubtitleQuery[] = [];
  const downloads: number[] = [];
  return {
    searches,
    downloads,
    client: {
      search: (query: SubtitleQuery) => {
        searches.push(query);
        return Promise.resolve((query.movieHash ? answers.byHash : answers.byQuery) ?? []);
      },
      download: (fileId: number) => {
        downloads.push(fileId);
        return Promise.resolve({ content: new TextEncoder().encode(`subtitle ${String(fileId)}`) });
      },
    },
  };
};

const film: Omit<SubtitleTarget, 'path'> = { kind: 'film', imdbId: 'tt0000123', title: 'Movie' };
const hash = () => Promise.resolve('0123456789abcdef');

describe('SubtitleFinder', () => {
  it('saves a subtitle found by hash, named for Plex', async () => {
    const fake = fakeClient({ byHash: [result(1, { moviehash_match: true })] });
    const outcome = await new SubtitleFinder({ client: fake.client, hash }).find({
      path: video,
      ...film,
    });
    expect(outcome).toMatchObject({ status: 'saved', hashMatch: true });
    expect(fake.searches).toEqual([{ movieHash: '0123456789abcdef' }]);
    expect(fake.downloads).toEqual([10]);
    expect(await readFile(join(folder, 'Movie (2020).en.srt'), 'utf8')).toBe('subtitle 10');
  });

  it('searches by id when the hash finds nothing made for this file', async () => {
    const fake = fakeClient({
      byHash: [result(1, { moviehash_match: false })],
      byQuery: [result(2, { hearing_impaired: true })],
    });
    const outcome = await new SubtitleFinder({ client: fake.client, hash }).find({
      path: video,
      ...film,
    });
    expect(outcome).toMatchObject({ status: 'saved', hashMatch: false });
    expect(fake.searches[1]).toEqual({ type: 'movie', imdbId: 'tt0000123' });
    expect(await readFile(join(folder, 'Movie (2020).en.sdh.srt'), 'utf8')).toBe('subtitle 20');
  });

  it('finds nothing without downloading', async () => {
    const fake = fakeClient({});
    const outcome = await new SubtitleFinder({ client: fake.client, hash }).find({
      path: video,
      ...film,
    });
    expect(outcome).toEqual({ status: 'not_found' });
    expect(fake.downloads).toEqual([]);
  });

  it("doesn't search when English subtitles are already beside the file", async () => {
    await writeFile(join(folder, 'Movie (2020).eng.srt'), 'mine');
    const fake = fakeClient({ byHash: [result(1, { moviehash_match: true })] });
    const outcome = await new SubtitleFinder({ client: fake.client, hash }).find({
      path: video,
      ...film,
    });
    expect(outcome).toMatchObject({
      status: 'present',
      sidecar: { fileName: 'Movie (2020).eng.srt' },
    });
    expect(fake.searches).toEqual([]);
  });

  it('hashes the real file when no hash function is given', async () => {
    const fake = fakeClient({});
    await new SubtitleFinder({ client: fake.client }).find({ path: video, ...film });
    expect(fake.searches[0]?.movieHash).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('describedQuery', () => {
  it("searches an episode by the series' ids with its season and episode", () => {
    expect(
      describedQuery({
        path: video,
        kind: 'episode',
        tmdbId: '1399',
        title: 'Show',
        seasonNumber: 1,
        episodeNumber: 3,
      }),
    ).toEqual({ type: 'episode', seasonNumber: 1, episodeNumber: 3, parentTmdbId: '1399' });
    expect(describedQuery({ path: video, kind: 'episode', title: 'Show' })).toBeUndefined();
  });

  it('searches by name and year without ids', () => {
    expect(describedQuery({ path: video, kind: 'film', title: 'Movie', year: 2020 })).toEqual({
      type: 'movie',
      query: 'Movie',
      year: 2020,
    });
    expect(describedQuery({ path: video, kind: 'film' })).toBeUndefined();
  });
});
