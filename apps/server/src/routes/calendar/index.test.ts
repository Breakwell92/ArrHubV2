import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CalendarEntry, Problem } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import calendar from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const start = async () => {
  const server = await createTestApp({ features: { calendar } });
  cleanups.push(() => server.app.close());
  const { database } = server;
  const title = (mediaType: 'film' | 'series' | 'anime', name: string, releaseDate?: string) =>
    database.titles.create({
      mediaType,
      title: name,
      externalIds: { tmdb: name },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      ...(releaseDate !== undefined && { releaseDate }),
    });
  const severance = title('series', 'Severance');
  const frieren = title('anime', 'Frieren');
  const dune = title('film', 'Dune', '2024-03-01');
  title('film', 'Heat', '1995-12-15');
  database.seasons.upsert(severance.id, [{ seasonNumber: 1, monitored: true, episodeCount: 3 }]);
  const [aired, later, undated] = database.episodes.upsert(severance.id, [
    {
      seasonNumber: 1,
      episodeNumber: 1,
      title: 'Good News',
      airDate: '2024-02-28',
      monitored: true,
    },
    { seasonNumber: 1, episodeNumber: 2, airDate: '2099-03-02', monitored: true },
    { seasonNumber: 1, episodeNumber: 3, monitored: true },
  ]);
  database.episodes.upsert(frieren.id, [
    { seasonNumber: 1, episodeNumber: 1, airDate: '2024-02-28', monitored: true },
  ]);
  database.files.create({
    titleId: dune.id,
    episodeIds: [],
    path: join(tmpdir(), 'Dune.mkv'),
    sizeBytes: 1,
  });
  const get = async (query: string) => {
    const response = await server.app.inject({ url: `/api/calendar?${query}`, headers: asAdmin });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  return { ...server, get, severance, dune, aired, later, undated };
};

const entries = ({ body }: { body: unknown }) => (body as { items: CalendarEntry[] }).items;

describe('the calendar', () => {
  it('lists episodes and films between two dates, with their status', async () => {
    const { get, severance, aired, dune } = await start();
    const response = await get('from=2024-01-01&to=2099-12-31');
    expect(response.status).toBe(200);
    expect(entries(response)).toEqual([
      {
        titleId: expect.any(String) as string,
        titleName: 'Frieren',
        mediaType: 'anime',
        date: '2024-02-28',
        episode: { id: expect.any(String) as string, seasonNumber: 1, episodeNumber: 1 },
        status: 'missing',
      },
      {
        titleId: severance.id,
        titleName: 'Severance',
        mediaType: 'series',
        date: '2024-02-28',
        episode: { id: aired?.id, seasonNumber: 1, episodeNumber: 1, title: 'Good News' },
        status: 'missing',
      },
      {
        titleId: dune.id,
        titleName: 'Dune',
        mediaType: 'film',
        date: '2024-03-01',
        status: 'downloaded',
      },
      expect.objectContaining({ titleName: 'Severance', date: '2099-03-02', status: 'upcoming' }),
    ]);
    expect((response.body as { total: number }).total).toBe(4);
  });

  it('marks an episode with a file downloaded', async () => {
    const { get, database, severance, aired } = await start();
    database.files.create({
      titleId: severance.id,
      episodeIds: aired ? [aired.id] : [],
      path: join(tmpdir(), 'Severance - S01E01.mkv'),
      sizeBytes: 1,
    });
    const [first] = entries(await get('from=2024-02-28&to=2024-02-28&mediaType=series'));
    expect(first).toMatchObject({ titleName: 'Severance', status: 'downloaded' });
  });

  it('filters by media type, sorts newest first and pages', async () => {
    const { get } = await start();
    const names = async (query: string) =>
      entries(await get(query)).map((entry) => `${entry.titleName} ${entry.date}`);
    expect(await names('from=1990-01-01&to=2099-12-31&mediaType=film')).toEqual([
      'Heat 1995-12-15',
      'Dune 2024-03-01',
    ]);
    expect(await names('from=1990-01-01&to=2099-12-31&sort=-date&pageSize=2&page=1')).toEqual([
      'Severance 2099-03-02',
      'Dune 2024-03-01',
    ]);
    expect(await names('from=2024-02-29&to=2024-02-29')).toEqual([]);
  });

  it('refuses dates the wrong way round', async () => {
    const { get } = await start();
    const response = await get('from=2024-02-01&to=2024-01-01');
    expect(response.status).toBe(400);
    expect((response.body as Problem).errors).toEqual([
      { path: 'query.to', message: 'must not be before from' },
    ]);
  });
});
