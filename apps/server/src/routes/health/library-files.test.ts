import { link, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  DeletedLibraryFiles,
  LibraryFile,
  MediaFile,
  MediaType,
  TitleId,
} from '@arrhub/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import healthFeature from './index.js';

let temp: string;
let media: string;
let test: Awaited<ReturnType<typeof createTestApp>>;

beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'arrhub-library-files-'));
  media = join(temp, 'media');
  await mkdir(media);
  test = await createTestApp({
    features: { health: healthFeature },
    config: { defaultIndexers: false, mediaRoots: [media] },
  });
  await test.app.ready();
});

afterEach(async () => {
  await test.app.close();
  await rm(temp, { recursive: true, force: true });
});

const addTitle = (mediaType: MediaType, title: string): TitleId =>
  test.database.titles.create({
    mediaType,
    title,
    externalIds: { [mediaType === 'game' ? 'igdb' : 'tmdb']: title },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
    rootFolder: media,
  }).id;

/** A library file on the disk. Each is created a moment after the last, so their order is known. */
const addFile = async (
  titleId: TitleId,
  path: string,
  {
    episodeIds = [],
    content = 'x',
  }: { episodeIds?: MediaFile['episodeIds']; content?: string } = {},
): Promise<MediaFile> => {
  const whole = join(media, path);
  await mkdir(dirname(whole), { recursive: true });
  await new Promise((resolve) => setTimeout(resolve, 15));
  await writeFile(whole, content);
  return test.database.files.create({
    titleId,
    episodeIds,
    path: whole,
    sizeBytes: content.length,
  });
};

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const list = async (query = '') => {
  const answer = await test.app.inject({
    url: `/api/health/cleanup/library-files${query}`,
    headers: asAdmin,
  });
  expect(answer.statusCode).toBe(200);
  return answer.json<{ items: LibraryFile[]; total: number }>();
};

const send = (payload: object) =>
  test.app.inject({
    method: 'POST',
    url: '/api/health/cleanup/delete-library-files',
    headers: asAdmin,
    payload,
  });
const remove = async (...files: Pick<MediaFile, 'id'>[]) => {
  const answer = await send({ fileIds: files.map(({ id }) => id), deletePermanently: true });
  expect(answer.statusCode).toBe(200);
  return answer.json<DeletedLibraryFiles>();
};

it('lists files by when they were created on the disk, a page at a time', async () => {
  const film = addTitle('film', 'Heat');
  const names = ['c.mkv', 'a.mkv', 'b.mkv'];
  for (const name of names) await addFile(film, name);
  // Written to later, which doesn't make it newer.
  await utimes(join(media, 'c.mkv'), new Date(), new Date(Date.now() + 60_000));
  const gone = await addFile(film, 'gone.mkv');
  await rm(gone.path);

  const all = await list();
  expect(all.total).toBe(3);
  expect(all.items.map(({ path }) => path)).toEqual(names.map((name) => join(media, name)));
  expect(all.items[0]).toMatchObject({ titleId: film, titleName: 'Heat', mediaType: 'film' });
  const second = await list('?page=2&pageSize=2');
  expect(second.total).toBe(3);
  expect(second.items.map(({ path }) => path)).toEqual([join(media, 'b.mkv')]);
});

it('says a file a torrent still shares would free nothing', async () => {
  const file = await addFile(addTitle('film', 'Heat'), 'a.mkv', { content: 'four' });
  await link(file.path, join(temp, 'seeding.mkv'));
  expect((await list()).items[0]).toMatchObject({ sizeBytes: 4, reclaimableBytes: 0 });
});

it('deletes a film file and stops looking for it, but keeps the title', async () => {
  const film = addTitle('film', 'Heat');
  const kept = addTitle('film', 'Ronin');
  const file = await addFile(film, 'Heat/a.mkv', { content: 'four' });
  await addFile(kept, 'Ronin/a.mkv');

  expect((await send({ fileIds: [file.id] })).statusCode).toBe(400);
  expect(await exists(file.path)).toBe(true);

  expect(await remove(file)).toEqual({ deleted: [file.id], failed: [], freedBytes: 4 });
  expect(await exists(dirname(file.path))).toBe(false);
  expect(test.database.files.get(file.id)).toBeUndefined();
  expect(test.database.titles.get(film)).toMatchObject({ title: 'Heat', monitored: false });
  expect(test.database.titles.get(kept)?.monitored).toBe(true);
  expect(test.database.history.list({ limit: 5, titleId: film })[0]?.type).toBe('file_deleted');
});

it('keeps looking for a film that has another file', async () => {
  const film = addTitle('film', 'Heat');
  const first = await addFile(film, 'a.mkv');
  await addFile(film, 'b.mkv');
  await remove(first);
  expect(test.database.titles.get(film)?.monitored).toBe(true);
});

it('stops looking for a deleted episode only, unless another file holds it', async () => {
  const show = addTitle('series', 'The Wire');
  const [season] = test.database.seasons.upsert(show, [
    { seasonNumber: 1, monitored: true, episodeCount: 3 },
  ]);
  if (!season) throw new Error('no season');
  const episodes = test.database.episodes.upsert(
    show,
    [1, 2, 3].map((episodeNumber) => ({ seasonNumber: 1, episodeNumber, monitored: true })),
  );
  const [one, two] = episodes;
  if (!one || !two) throw new Error('no episodes');
  const both = await addFile(show, 'S01/E01-02.mkv', { episodeIds: [one.id, two.id] });
  await addFile(show, 'S01/E02.mkv', { episodeIds: [two.id] });

  await remove(both);
  expect(test.database.episodes.listByTitle(show).map(({ monitored }) => monitored)).toEqual([
    false,
    true,
    true,
  ]);
  expect(test.database.titles.get(show)?.monitored).toBe(true);
});

it('stops looking for a game only on the platform whose file went', async () => {
  const game = addTitle('game', 'Halo');
  test.database.gamePlatforms.set(game, [
    { platform: 'switch', monitored: true },
    { platform: 'windows', monitored: true },
  ]);
  const file = await addFile(game, 'Halo/Nintendo Switch/Halo.nsp');
  const before = test.database.gamePlatforms.list(game);
  await remove(file);
  const after = test.database.gamePlatforms.list(game);
  expect(before.every(({ monitored }) => monitored)).toBe(true);
  expect(after.find(({ platform }) => platform === 'switch')?.monitored).toBe(false);
  expect(after.find(({ platform }) => platform === 'windows')?.monitored).toBe(true);
  expect(test.database.titles.get(game)?.monitored).toBe(true);
});

it('reports what it could not delete, and still deletes the rest', async () => {
  const film = addTitle('film', 'Heat');
  const good = await addFile(film, 'good.mkv');
  const outsidePath = join(temp, 'outside.mkv');
  await writeFile(outsidePath, 'x');
  const outside = test.database.files.create({
    titleId: film,
    episodeIds: [],
    path: outsidePath,
    sizeBytes: 1,
  });
  // As when the disk isn't mounted: ArrHub must not forget the file.
  const missing = await addFile(film, 'missing.mkv');
  await rm(missing.path);

  const result = await remove(outside, missing, good);
  expect(result.deleted).toEqual([good.id]);
  expect(result.failed.map(({ id }) => id)).toEqual([outside.id, missing.id]);
  expect(await exists(outsidePath)).toBe(true);
  expect(test.database.files.get(missing.id)).toBeDefined();
  expect(test.database.titles.get(film)?.monitored).toBe(true);
});
