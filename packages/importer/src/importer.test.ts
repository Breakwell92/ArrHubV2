import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  InfoHashSchema,
  IndexerIdSchema,
  LanguageCodeSchema,
  PluginError,
} from '@arrhub/contracts';
import type { FileEntry, Grab, SearchTarget, ServerEvent, Title } from '@arrhub/contracts';
import { createFakeMediaTypeModule, FakeDownloadClient } from '@arrhub/contracts/fakes';
import { openMemoryDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import { grabTag } from '@arrhub/search';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PostImportHook } from './hook.js';
import { Importer, QueueError } from './importer.js';
import type { ImporterDeps } from './ports.js';
import type { FileSystem } from './transfer.js';

const hash = InfoHashSchema.parse('08ada5a7a6183aae1e09d831df6748d566095a10');
const releaseName = 'The.Matrix.1999.1080p.BluRay.x264-GRP';
const remoteSave = '/remote/downloads';

// Keeps videos, without samples, and names them "Title (year)/Title (year).ext".
const module = createFakeMediaTypeModule({
  selectFiles: (files: readonly FileEntry[]) =>
    files
      .filter(({ path }) => path.endsWith('.mkv') && !/sample/i.test(path))
      .map((file) => ({ file, episodes: [] })),
  buildPath: ({ item, file }) => {
    const name = `${item.title.title} (${String(item.title.year)})`;
    return `${name}/${name}${file.path.slice(file.path.lastIndexOf('.'))}`;
  },
  buildFolder: ({ item }) => `${item.title.title} (${String(item.title.year)})`,
});

let folder: string;
let downloads: string;
let library: string;
let database: Database;
let client: FakeDownloadClient;
let events: ServerEvent[];
let searches: SearchTarget[];
let title: Title;
let grab: Grab;

const make = (deps: Partial<ImporterDeps> = {}) =>
  new Importer({
    store: database,
    modules: { get: (id) => (id === 'film' ? module : undefined) },
    client: () => client,
    settings: () => ({
      pathMappings: [{ downloadClientPath: remoteSave, serverPath: downloads }],
      mediaRoots: [library],
      rootFolder: () => join(library, 'Films'),
    }),
    events: { publish: (event) => events.push(event) },
    searchAgain: (target) => searches.push(target),
    ...deps,
  });

const write = async (path: string, content: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
};

const torrentFiles = [
  { path: `${releaseName}/${releaseName}.mkv`, sizeBytes: 5 },
  { path: `${releaseName}/Sample/sample.mkv`, sizeBytes: 1 },
  { path: `${releaseName}/info.nfo`, sizeBytes: 1 },
];

const finish = () => {
  client.update(hash, {
    status: 'seeding',
    progress: 1,
    sizeBytes: 7,
    downloadedBytes: 7,
    contentPath: `${remoteSave}/${releaseName}`,
  });
};

const libraryFile = () => join(library, 'Films', 'The Matrix (1999)', 'The Matrix (1999).mkv');
const ofType = <T extends ServerEvent['type']>(type: T) =>
  events.filter((event): event is Extract<ServerEvent, { type: T }> => event.type === type);

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-importer-'));
  downloads = join(folder, 'downloads');
  library = join(folder, 'library');
  database = openMemoryDatabase();
  client = new FakeDownloadClient();
  events = [];
  searches = [];
  title = database.titles.create({
    mediaType: 'film',
    title: 'The Matrix',
    year: 1999,
    externalIds: { tmdb: '603' },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
  });
  const release = database.releases.record({
    parsed: {
      rawTitle: releaseName,
      alternativeTitles: [],
      seasons: [],
      episodes: [],
      absoluteEpisodes: [],
      complete: false,
      quality: 'bluray-1080p',
      releaseGroup: 'GRP',
      audioLanguages: [LanguageCodeSchema.parse('en')],
      subtitleLanguages: [],
      languageTokens: [],
      proper: false,
      repack: false,
    },
    titleId: title.id,
    releaseName,
    indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
    downloadUrl: 'https://indexer.example/download/1.torrent',
    infoHash: hash,
    sizeBytes: 7,
    categories: [2000],
    attributes: {},
  });
  grab = database.grabs.create({
    titleId: title.id,
    releaseId: release.id,
    magnetUri: `magnet:?xt=urn:btih:${hash}`,
    infoHash: hash,
    status: 'sent',
  });
  await client.add({
    source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` },
    mode: 'start',
    category: 'arrhub-films',
    tags: [grabTag(grab.id)],
  });
  client.setFiles(hash, torrentFiles);
  client.update(hash, {
    torrentName: releaseName,
    savePath: remoteSave,
    progress: 0.5,
    downloadedBytes: 3,
    downloadBytesPerSecond: 100,
    etaSeconds: 40,
  });
  for (const file of torrentFiles) await write(join(downloads, ...file.path.split('/')), 'video');
});

afterEach(async () => {
  database.close();
  await rm(folder, { recursive: true, force: true });
});

describe('Importer.poll', () => {
  it('follows a download and sends its progress', async () => {
    await make().poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    expect(item).toMatchObject({
      status: 'downloading',
      progress: 0.5,
      torrentName: releaseName,
      downloadPath: downloads,
    });
    expect(ofType('queue_progress')).toEqual([
      {
        type: 'queue_progress',
        items: [expect.objectContaining({ titleName: 'The Matrix', downloadBytesPerSecond: 100 })],
        removed: [],
      },
    ]);
    await expect(stat(library)).rejects.toThrow();
  });

  it("names the files with what the module's prepare fills in, and records the stored title", async () => {
    // As for a game, whose name the library doesn't keep.
    database.titles.update(title.id, { title: 'IGDB game 1942', year: null });
    const filling = createFakeMediaTypeModule({
      ...module,
      prepare: (item, purpose) =>
        Promise.resolve({
          ...item,
          title: { ...item.title, title: `The Matrix ${purpose}`, year: 1999 },
        }),
    });
    const importer = make({ modules: { get: () => filling } });
    await importer.poll();
    finish();
    await importer.poll();
    const named = join(
      library,
      'Films',
      'The Matrix import (1999)',
      'The Matrix import (1999).mkv',
    );
    expect((await stat(named)).isFile()).toBe(true);
    expect(database.titles.get(title.id)?.title).toBe('IGDB game 1942');
  });

  it("fails the import with the reason when the module's prepare can't, to try again later", async () => {
    const failing = createFakeMediaTypeModule({
      ...module,
      prepare: () => Promise.reject(new PluginError('unreachable', 'IGDB could not be reached')),
    });
    const importer = make({ modules: { get: () => failing } });
    await importer.poll();
    finish();
    await importer.poll();
    expect(ofType('import_done')[0]?.result).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('IGDB could not be reached') as unknown,
    });
    await expect(stat(library)).rejects.toThrow();
  });

  it('sends nothing when nothing changed', async () => {
    const importer = make();
    await importer.poll();
    await importer.poll();
    expect(ofType('queue_progress')).toHaveLength(1);
  });

  it('links a finished download into the library and keeps it seeding', async () => {
    const importer = make();
    await importer.poll();
    finish();
    await importer.poll();

    const source = join(downloads, releaseName, `${releaseName}.mkv`);
    expect((await stat(libraryFile())).ino).toBe((await stat(source)).ino);
    expect(await readFile(source, 'utf8')).toBe('video');
    expect(client.calls.map(({ method }) => method)).not.toContain('remove');

    const [item] = database.downloads.list({ grabId: grab.id });
    expect(item?.status).toBe('imported');
    expect(database.grabs.get(grab.id)?.status).toBe('grabbed');
    expect(database.files.listByTitle(title.id)).toEqual([
      expect.objectContaining({
        path: libraryFile(),
        quality: 'bluray-1080p',
        releaseGroup: 'GRP',
        episodeIds: [],
      }),
    ]);
    expect(database.history.list({ limit: 10 })[0]).toMatchObject({ type: 'imported' });
    const [done] = ofType('import_done');
    expect(done?.result).toMatchObject({
      status: 'imported',
      files: [{ sourcePath: source, destinationPath: libraryFile(), sizeBytes: 5 }],
    });
    expect(ofType('queue_progress').at(-1)?.items[0]).toMatchObject({
      status: 'imported',
      importResult: { status: 'imported' },
    });

    // Imported downloads are no longer followed.
    const calls = client.calls.length;
    await importer.poll();
    expect(client.calls).toHaveLength(calls);
  });

  it('copies when the library is on another disk', async () => {
    const crossDisk: FileSystem = {
      link: () => Promise.reject(Object.assign(new Error('cross-device'), { code: 'EXDEV' })),
    };
    finish();
    await make({ fileSystem: crossDisk }).poll();
    const source = join(downloads, releaseName, `${releaseName}.mkv`);
    expect(await readFile(libraryFile(), 'utf8')).toBe('video');
    expect((await stat(libraryFile())).ino).not.toBe((await stat(source)).ino);
  });

  it('says which folder it may not write to', async () => {
    const denied: FileSystem = {
      link: (_, path) =>
        Promise.reject(
          Object.assign(new Error(`EACCES: permission denied, link -> '${path}'`), {
            code: 'EACCES',
            syscall: 'link',
            dest: path,
          }),
        ),
    };
    finish();
    await make({ fileSystem: denied }).poll();
    expect(ofType('import_done')[0]?.result).toMatchObject({
      status: 'failed',
      error: `ArrHub can't write to ${dirname(libraryFile())}. Give the user ArrHub runs as write access to the media folder.`,
    });
  });

  it('replaces the file of an older release', async () => {
    const old = join(library, 'Films', 'The Matrix (1999)', 'The Matrix (1999) DVD.mkv');
    await write(old, 'old');
    database.files.create({ titleId: title.id, episodeIds: [], path: old, sizeBytes: 3 });
    finish();
    await make().poll();
    await expect(stat(old)).rejects.toThrow();
    expect(database.files.listByTitle(title.id).map(({ path }) => path)).toEqual([libraryFile()]);
  });

  it("replaces only a game's files for the same platform", async () => {
    database.titles.update(title.id, { mediaType: 'game', externalIds: { igdb: '1942' } });
    const grabbed = database.releases.get(grab.releaseId) ?? fail();
    const sameAs = (name: string, platform?: 'switch') =>
      database.releases.record({
        ...grabbed,
        releaseName: name,
        downloadUrl: `https://indexer.example/download/${name}.torrent`,
        infoHash: undefined,
        parsed: { ...grabbed.parsed, rawTitle: name, ...(platform && { platform }) },
      });
    const switchFile = join(library, 'Films', 'Switch', 'game.nsp');
    const older = join(library, 'Films', 'Older', 'game.iso');
    const unknown = join(library, 'Films', 'Found', 'game.iso');
    for (const path of [switchFile, older, unknown]) await write(path, 'old');
    const add = (path: string, releaseId?: string) =>
      database.files.create({
        titleId: title.id,
        episodeIds: [],
        path,
        sizeBytes: 3,
        ...(releaseId !== undefined && { releaseId: releaseId as never }),
      });
    add(switchFile, sameAs('Game.NSW-GRP', 'switch').id);
    add(older, sameAs('Game.Older-GRP').id);
    // Already in the library, with no release to say its platform.
    add(unknown);
    finish();
    await make({ modules: { get: (id) => (id === 'game' ? module : undefined) } }).poll();
    await expect(stat(older)).rejects.toThrow();
    expect(await readFile(switchFile, 'utf8')).toBe('old');
    expect(
      database.files
        .listByTitle(title.id)
        .map(({ path }) => path)
        .toSorted(),
    ).toEqual([unknown, switchFile, libraryFile()].toSorted());
  });

  it('can be paused by the post-import hook, and resumed', async () => {
    const seen: string[] = [];
    const hook: PostImportHook = (input) => {
      seen.push(...input.files.map(({ destinationPath }) => destinationPath));
      expect(input.release).not.toHaveProperty('downloadUrl');
      return Promise.resolve({ action: 'pause', reason: 'Waiting for the language check' });
    };
    const importer = make({ hook });
    finish();
    await importer.poll();
    expect(seen).toEqual([libraryFile()]);
    await expect(stat(library)).rejects.toThrow();
    const [item] = database.downloads.list({ grabId: grab.id });
    expect(item).toMatchObject({
      status: 'seeding',
      error: 'Import paused: Waiting for the language check',
    });

    // Held, so it isn't asked again.
    await importer.poll();
    expect(seen).toHaveLength(1);

    const result = await importer.resume(item?.id ?? fail());
    expect(result?.status).toBe('imported');
    expect(await readFile(libraryFile(), 'utf8')).toBe('video');
    expect(database.downloads.get(item?.id ?? fail())).not.toHaveProperty('error');
  });

  it('writes nothing outside the media roots', async () => {
    database.titles.update(title.id, { rootFolder: join(folder, 'elsewhere') });
    finish();
    await make().poll();
    await expect(stat(join(folder, 'elsewhere'))).rejects.toThrow();
    expect(ofType('import_done')[0]?.result).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('not inside a media root') as unknown,
    });
    expect(database.history.list({ limit: 10 })[0]).toMatchObject({ type: 'import_failed' });
    const [item] = database.downloads.list({ grabId: grab.id });
    expect(item?.error).toMatch(/^Import failed: /);
  });

  describe("with the title's own folder", () => {
    const warnings: string[] = [];
    const log = { warn: (_: object, message: string) => warnings.push(message), info: () => {} };
    beforeEach(() => {
      warnings.length = 0;
    });

    it('puts new files in it, even when the naming format would choose another name', async () => {
      // As a title imported from Sonarr, whose folder has no year.
      const own = join(library, 'Films', 'Matrix');
      database.titles.update(title.id, { folder: own });
      finish();
      await make({ log }).poll();
      const placed = join(own, 'The Matrix (1999).mkv');
      expect(await readFile(placed, 'utf8')).toBe('video');
      await expect(stat(libraryFile())).rejects.toThrow();
      expect(database.files.listByTitle(title.id)).toEqual([
        expect.objectContaining({ path: placed }),
      ]);
      expect(warnings).toEqual([]);
    });

    it('needs no root folder or media folder', async () => {
      const own = join(library, 'Films', 'Matrix');
      database.titles.update(title.id, { folder: own });
      finish();
      await make({
        log,
        settings: () => ({
          pathMappings: [{ downloadClientPath: remoteSave, serverPath: downloads }],
          mediaRoots: [library],
          rootFolder: () => undefined,
        }),
      }).poll();
      expect(ofType('import_done')[0]?.result.status).toBe('imported');
      expect(await readFile(join(own, 'The Matrix (1999).mkv'), 'utf8')).toBe('video');
    });

    it('is not used outside the media roots, and the log says so', async () => {
      const own = join(folder, 'elsewhere', 'Matrix');
      database.titles.update(title.id, { folder: own });
      finish();
      await make({ log }).poll();
      await expect(stat(join(folder, 'elsewhere'))).rejects.toThrow();
      expect(await readFile(libraryFile(), 'utf8')).toBe('video');
      expect(warnings).toEqual([expect.stringContaining('not inside a media root')]);
    });

    it('is not used when it is a media root itself', async () => {
      database.titles.update(title.id, { folder: library });
      finish();
      await make({ log }).poll();
      expect(await readFile(libraryFile(), 'utf8')).toBe('video');
      expect(warnings).toHaveLength(1);
    });

    it('is not used by a media module that names no title folder', async () => {
      const own = join(library, 'Films', 'Matrix');
      database.titles.update(title.id, { folder: own });
      const withoutFolder = { ...module };
      delete withoutFolder.buildFolder;
      finish();
      await make({ log, modules: { get: () => withoutFolder } }).poll();
      expect(await readFile(libraryFile(), 'utf8')).toBe('video');
      expect(warnings).toEqual([expect.stringContaining("can't name a title's folder")]);
    });
  });

  it('says when a path mapping is missing', async () => {
    finish();
    await make({
      settings: () => ({ pathMappings: [], mediaRoots: [library], rootFolder: () => library }),
    }).poll();
    expect(ofType('import_done')[0]?.result.error).toContain('add a path mapping');
  });

  it('skips a download with nothing worth importing', async () => {
    client.setFiles(hash, [{ path: `${releaseName}/sample.mkv`, sizeBytes: 1 }]);
    finish();
    await make().poll();
    expect(ofType('import_done')[0]?.result.status).toBe('skipped');
  });

  it('notices a torrent removed in qBittorrent', async () => {
    const importer = make();
    await importer.poll();
    await client.remove(hash, { deleteData: false });
    await importer.poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    expect(item).toMatchObject({
      status: 'error',
      error: 'The torrent is no longer in qBittorrent',
    });
    expect(database.history.list({ limit: 10 })[0]).toMatchObject({ type: 'download_failed' });
    expect(database.grabs.get(grab.id)?.status).toBe('failed');
  });
});

describe('Importer.retry', () => {
  // Without a path mapping the import fails, as on a server whose mapping was missing.
  let mapped: boolean;
  let clock: number;
  const makeRetrying = (deps: Partial<ImporterDeps> = {}) =>
    make({
      settings: () => ({
        pathMappings: mapped ? [{ downloadClientPath: remoteSave, serverPath: downloads }] : [],
        mediaRoots: [library],
        rootFolder: () => join(library, 'Films'),
      }),
      now: () => new Date(clock),
      ...deps,
    });
  const failedOnce = async (importer: Importer) => {
    mapped = false;
    finish();
    await importer.poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    expect(database.imports.get(item?.id ?? fail())).toMatchObject({
      result: { status: 'failed' },
    });
    return item?.id ?? fail();
  };

  beforeEach(() => {
    // The database stamps each import with the real time.
    clock = Date.now();
  });

  it('imports a failed download now, without waiting for the hourly retry', async () => {
    const importer = makeRetrying();
    const id = await failedOnce(importer);
    mapped = true;
    events = [];

    const result = await importer.retry(id);
    expect(result).toMatchObject({ status: 'imported' });
    expect(await readFile(libraryFile(), 'utf8')).toBe('video');
    expect(database.downloads.get(id)).toMatchObject({ status: 'imported' });
    expect(database.downloads.get(id)).not.toHaveProperty('error');
    expect(ofType('import_done')).toHaveLength(1);
    expect(ofType('queue_progress').at(-1)?.items[0]).toMatchObject({
      id,
      status: 'imported',
      importResult: { status: 'imported' },
    });
    // Imported, so there is nothing left to try again.
    await expect(importer.retry(id)).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('says why when it fails again, and the hourly retry still runs', async () => {
    const importer = makeRetrying();
    const id = await failedOnce(importer);

    const result = await importer.retry(id);
    expect(result).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('add a path mapping') as unknown,
    });
    expect(database.downloads.get(id)?.error).toMatch(/^Import failed: .*add a path mapping/);
    expect(database.history.list({ limit: 10 })[0]).toMatchObject({ type: 'import_failed' });

    // An hour after the manual retry, the poll tries again by itself.
    clock = Date.now();
    mapped = true;
    clock += 59 * 60_000;
    await importer.poll();
    expect(database.downloads.get(id)?.status).not.toBe('imported');
    clock += 2 * 60_000;
    await importer.poll();
    expect(database.downloads.get(id)?.status).toBe('imported');
  });

  it('imports once when two retries come at once', async () => {
    let asked = 0;
    const hook: PostImportHook = async () => {
      asked += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { action: 'continue' };
    };
    const importer = makeRetrying({ hook });
    const id = await failedOnce(importer);
    mapped = true;
    events = [];

    const [first, second] = await Promise.all([importer.retry(id), importer.retry(id)]);
    expect(asked).toBe(1);
    expect(first?.status).toBe('imported');
    expect(second).toBe(first);
    expect(ofType('import_done')).toHaveLength(1);
  });

  it('joins an import the hourly retry already started', async () => {
    let release: () => void = () => undefined;
    let started: () => void = () => undefined;
    const isStarted = new Promise<void>((resolve) => (started = resolve));
    let asked = 0;
    const hook: PostImportHook = async () => {
      asked += 1;
      started();
      await new Promise<void>((resolve) => (release = resolve));
      return { action: 'continue' };
    };
    const importer = makeRetrying();
    const id = await failedOnce(importer);
    importer.useHook(hook);
    mapped = true;
    clock += 61 * 60_000;

    const polling = importer.poll();
    await isStarted;
    const retrying = importer.retry(id);
    // Nor does the poll start it a second time, nor a resume.
    await importer.poll();
    await expect(importer.resume(id)).rejects.toMatchObject({ kind: 'conflict' });
    release();
    const [result] = await Promise.all([retrying, polling]);
    expect(asked).toBe(1);
    expect(result?.status).toBe('imported');
    expect(
      ofType('import_done').filter(({ result: done }) => done.status === 'imported'),
    ).toHaveLength(1);
  });

  it('refuses what is not a failed import, and an unknown download', async () => {
    const importer = makeRetrying();
    await expect(importer.retry(title.id as never)).rejects.toMatchObject({ kind: 'not_found' });
    mapped = true;
    await importer.poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    // Still downloading, with no import yet.
    await expect(importer.retry(item?.id ?? fail())).rejects.toMatchObject({ kind: 'conflict' });
    client.fail('listByTag', new PluginError('unreachable', 'down'));
    await expect(importer.retry(item?.id ?? fail())).rejects.toMatchObject({
      kind: 'unreachable',
    });
  });
});

describe('Importer.remove', () => {
  it('removes the torrent and its data, blocklists it and searches again', async () => {
    const importer = make();
    await importer.poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    const id = item?.id ?? fail();
    await importer.remove(id, { blocklist: true, searchAgain: true });

    expect(client.calls.at(-1)).toEqual({ method: 'remove', args: [hash, { deleteData: true }] });
    expect(database.downloads.get(id)).toBeUndefined();
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ releaseName, reason: 'manual', titleId: title.id }),
    ]);
    expect(database.grabs.get(grab.id)?.status).toBe('failed');
    expect(searches).toEqual([{ titleId: title.id }]);
    expect(ofType('queue_progress').at(-1)).toEqual({
      type: 'queue_progress',
      items: [],
      removed: [id],
    });
  });

  it("leaves a torrent that doesn't carry the grab's tag", async () => {
    const importer = make();
    await importer.poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    await client.removeTags(hash, [grabTag(grab.id)]);
    await importer.remove(item?.id ?? fail(), {});
    expect(client.calls.map(({ method }) => method)).not.toContain('remove');
    expect(searches).toEqual([]);
    expect(database.blocklist.list()).toEqual([]);
  });

  it('leaves a tagged torrent outside the arrhub- categories', async () => {
    const importer = make();
    await importer.poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    await client.setCategory(hash, 'radarr');
    await importer.remove(item?.id ?? fail(), {});
    expect(client.calls.map(({ method }) => method)).not.toContain('remove');
    expect(database.downloads.list()).toEqual([]);
  });

  it('refuses an unknown download, and one qBittorrent cannot remove', async () => {
    const importer = make();
    await expect(importer.remove(title.id as never, {})).rejects.toBeInstanceOf(QueueError);
    await importer.poll();
    const [item] = database.downloads.list({ grabId: grab.id });
    client.fail('listByTag', new PluginError('unreachable', 'down'));
    await expect(importer.remove(item?.id ?? fail(), {})).rejects.toMatchObject({
      kind: 'unreachable',
    });
    expect(database.downloads.list()).toHaveLength(1);
  });
});

function fail(): never {
  throw new Error('missing');
}
