import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AlbumDownload,
  FileLinks,
  FileMagnet,
  GameDownload,
  IndexerId,
  MediaFile,
  ReleaseId,
} from '@arrhub/contracts';
import { ProbeFailedError, ProbeMissingError } from '@arrhub/media-files';
import type { ProbeRunner } from '@arrhub/media-files';
import { afterEach, describe, expect, it } from 'vitest';
import { adminToken, asAdmin, createTestApp } from '../../testing/app.js';
import { createFilesFeature, linkLifetimeMs } from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const content = 'abcdefghijklmnopqrstuvwxyz';
const title = {
  title: 'Heat',
  externalIds: { tmdb: '949' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
};

const probeOutput = JSON.stringify({
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '10' },
  streams: [
    { index: 0, codec_type: 'video', codec_name: 'h264', width: 640, height: 360 },
    { index: 1, codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'eng' } },
  ],
});

interface StartOptions {
  /** No admin token. */
  open?: boolean;
  run?: ProbeRunner;
}

/** A server with a film and a season of three episodes, two of them in one file. */
const start = async ({ open = false, run }: StartOptions = {}) => {
  const token = open ? undefined : adminToken;
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-files-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const library = join(folder, 'library');
  const outside = join(folder, 'outside');
  await mkdir(join(library, 'Show'), { recursive: true });
  await mkdir(outside);
  await writeFile(join(outside, 'secret.mp4'), 'secret');
  let time = Date.now();
  const server = await createTestApp({
    config: { mediaRoots: [library], adminToken: token },
    features: {
      files: createFilesFeature({
        probe: { run: run ?? (() => Promise.resolve(probeOutput)) },
        now: () => time,
      }),
    },
  });
  const { app, database } = server;
  cleanups.push(() => app.close());

  let films = 0;
  const addFile = async (path: string, input: Partial<MediaFile> = {}) => {
    await writeFile(path, content).catch(() => undefined);
    films += 1;
    const film = { ...title, mediaType: 'film' as const, externalIds: { tmdb: String(films) } };
    const titleId = input.titleId ?? database.titles.create(film).id;
    return database.files.create({ titleId, episodeIds: [], path, sizeBytes: 26, ...input });
  };
  const film = await addFile(join(library, 'Amélie (2001).mp4'));

  const show = database.titles.create({ ...title, title: 'Show', mediaType: 'series' });
  const [season] = database.seasons.upsert(show.id, [
    { seasonNumber: 1, monitored: true, episodeCount: 3 },
    { seasonNumber: 2, monitored: true, episodeCount: 1 },
  ]);
  const episodes = database.episodes.upsert(show.id, [
    { seasonNumber: 1, episodeNumber: 1, monitored: true },
    { seasonNumber: 1, episodeNumber: 2, monitored: true },
    { seasonNumber: 1, episodeNumber: 3, monitored: true },
    { seasonNumber: 2, episodeNumber: 1, monitored: true },
  ]);
  const episode = (index: number) => {
    const found = episodes[index];
    if (!found) throw new Error(`There is no episode ${String(index)}`);
    return found.id;
  };
  const inShow = (name: string) => join(library, 'Show', name);
  // Added out of order, so the order in the answer comes from the episodes.
  const third = await addFile(inShow('S01E03.mkv'), { titleId: show.id, episodeIds: [episode(2)] });
  const firstTwo = await addFile(inShow('S01E01-E02.mkv'), {
    titleId: show.id,
    episodeIds: [episode(0), episode(1)],
  });
  await addFile(inShow('S02E01.mkv'), { titleId: show.id, episodeIds: [episode(3)] });

  const headers = token === undefined ? {} : asAdmin;
  const get = (url: string, more: Record<string, string> = {}, method: 'GET' | 'HEAD' = 'GET') =>
    app.inject({ method, url, headers: more });
  const links = async (fileId: string, as: Record<string, string> = headers) =>
    (
      await app.inject({ method: 'POST', url: `/api/files/${fileId}/links`, headers: as })
    ).json<FileLinks>();
  return {
    ...server,
    library,
    outside,
    film,
    third,
    firstTwo,
    season,
    addFile,
    get,
    links,
    headers,
    later: (ms: number) => {
      time += ms;
    },
  };
};

describe('file links', () => {
  it('names the file and links to it', async () => {
    const { links, film } = await start();
    const answer = await links(film.id);
    expect(answer).toMatchObject({
      id: film.id,
      episodeIds: [],
      sizeBytes: 26,
      fileName: 'Amélie (2001).mp4',
    });
    expect(answer.streamUrl).toMatch(new RegExp(`^/api/files/${film.id}/stream\\?signature=`));
    expect(answer.downloadUrl).toMatch(new RegExp(`^/api/files/${film.id}/download\\?signature=`));
    expect(Date.parse(answer.expiresAt) - Date.now()).toBeGreaterThan(linkLifetimeMs - 60_000);
  });

  it("lists a season's files in episode order, a file with two episodes once", async () => {
    const { app, season, firstTwo, third, headers } = await start();
    const response = await app.inject({
      method: 'POST',
      url: `/api/files/seasons/${String(season?.id)}/links`,
      headers,
    });
    expect(response.statusCode).toBe(201);
    const { files } = response.json<{ files: FileLinks[] }>();
    expect(files.map(({ id }) => id)).toEqual([firstTwo.id, third.id]);
    expect(files.map(({ fileName }) => fileName)).toEqual(['S01E01-E02.mkv', 'S01E03.mkv']);
    const missing = await app.inject({
      method: 'POST',
      url: '/api/files/seasons/00000000-0000-4000-8000-000000000009/links',
      headers,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('answers 404 for a file the library does not have', async () => {
    const { app, headers } = await start();
    const url = '/api/files/00000000-0000-4000-8000-000000000009/links';
    expect((await app.inject({ method: 'POST', url, headers })).statusCode).toBe(404);
  });
});

describe('streaming', () => {
  it('plays the file, and any part of it', async () => {
    const { get, links, film } = await start();
    const { streamUrl } = await links(film.id);
    const whole = await get(streamUrl);
    expect(whole.statusCode).toBe(200);
    expect(whole.body).toBe(content);
    expect(whole.headers).toMatchObject({
      'content-type': 'video/mp4',
      'accept-ranges': 'bytes',
      'content-length': '26',
    });
    expect(whole.headers['content-disposition']).toBeUndefined();

    const part = await get(streamUrl, { range: 'bytes=3-5' });
    expect([part.statusCode, part.body, part.headers['content-range']]).toEqual([
      206,
      'def',
      'bytes 3-5/26',
    ]);
    const beyond = await get(streamUrl, { range: 'bytes=26-' });
    expect(beyond.statusCode).toBe(416);
    expect(beyond.headers['content-range']).toBe('bytes */26');
    expect(beyond.json()).toMatchObject({ status: 416 });

    const head = await get(streamUrl, {}, 'HEAD');
    expect([head.statusCode, head.body, head.headers['content-length']]).toEqual([200, '', '26']);
  });

  it('downloads under a clean name, resuming where it stopped', async () => {
    const { get, links, film } = await start();
    const { downloadUrl } = await links(film.id);
    const response = await get(downloadUrl);
    expect(response.headers['content-type']).toBe('application/octet-stream');
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="Amelie (2001).mp4"; filename*=UTF-8''Am%C3%A9lie%20%282001%29.mp4`,
    );
    const resumed = await get(downloadUrl, {
      range: 'bytes=20-',
      'if-range': String(response.headers.etag),
    });
    expect([resumed.statusCode, resumed.body]).toEqual([206, 'uvwxyz']);
  });

  it('serves only recorded files inside a media folder', async () => {
    const { get, links, addFile, library, outside, film, database } = await start();
    const outsider = await addFile(join(outside, 'secret.mp4'));
    // A link in the library that leads out of it. A junction needs no rights on Windows.
    await symlink(outside, join(library, 'escape'), 'junction');
    const escaper = await addFile(join(library, 'escape', 'secret.mp4'));
    const gone = await addFile(join(library, 'gone.mp4'));
    await rm(join(library, 'gone.mp4'));
    for (const file of [outsider, escaper, gone]) {
      const { streamUrl, downloadUrl } = await links(file.id);
      for (const url of [streamUrl, downloadUrl]) {
        const response = await get(url);
        expect([url, response.statusCode]).toEqual([url, 404]);
        expect(response.body).not.toContain('secret');
      }
    }
    // The path comes only from the database.
    const { streamUrl } = await links(film.id);
    database.files.delete(film.id);
    expect((await get(streamUrl)).statusCode).toBe(404);
  });
});

describe('with an admin token', () => {
  it('needs the token to make links, and takes the link instead of a token', async () => {
    const { app, film, get, links } = await start();
    const refused = await app.inject({ method: 'POST', url: `/api/files/${film.id}/links` });
    expect(refused.statusCode).toBe(401);
    const { streamUrl } = await links(film.id);
    expect((await get(streamUrl)).statusCode).toBe(200);
    expect((await get(`/api/files/${film.id}/stream?signature=made-up`)).statusCode).toBe(401);
    expect((await get(`/api/files/${film.id}/stream`, asAdmin)).statusCode).toBe(401);
  });

  it('refuses a link that has expired, was changed or is for another file', async () => {
    const { film, third, get, links, later } = await start();
    const { streamUrl, downloadUrl } = await links(film.id);
    const signature = new URL(streamUrl, 'http://x').searchParams.get('signature') ?? '';
    expect((await get(`/api/files/${third.id}/stream?signature=${signature}`)).statusCode).toBe(
      401,
    );
    const [expires, owner, mac] = signature.split('.');
    const longer = `${String(Number(expires) + 86_400)}.${owner ?? ''}.${mac ?? ''}`;
    expect((await get(`/api/files/${film.id}/stream?signature=${longer}`)).statusCode).toBe(401);
    later(linkLifetimeMs + 1000);
    expect((await get(streamUrl)).statusCode).toBe(401);
    expect((await get(downloadUrl)).statusCode).toBe(401);
  });

  it("ends a device's links when the device is revoked", async () => {
    const { film, get, links, pairDevice, database } = await start();
    const { device, headers } = pairDevice();
    const { streamUrl } = await links(film.id, headers);
    expect(streamUrl).toContain(device.id);
    expect((await get(streamUrl)).statusCode).toBe(200);
    database.devices.revoke(device.id);
    expect((await get(streamUrl)).statusCode).toBe(401);
  });
});

describe('an album', () => {
  const album = async (options?: StartOptions) => {
    const server = await start(options);
    const { app, database, addFile, library } = server;
    const { id } = database.titles.create({
      ...title,
      title: 'Static: Bloom',
      year: 2019,
      mediaType: 'music',
      externalIds: { musicbrainz: 'b1392450-e666-3926-a536-22c65f834433' },
    });
    const folder = join(library, 'Static Bloom');
    for (const disc of ['CD1', 'CD2']) {
      await mkdir(join(folder, disc), { recursive: true });
      await addFile(join(folder, disc, '01 - Song.flac'), { titleId: id });
    }
    const link = (headers = server.headers) =>
      app.inject({ method: 'POST', url: `/api/files/albums/${id}/links`, headers });
    return { ...server, id, folder, link };
  };

  it('saves as one ZIP, with its disc folders', async () => {
    const { get, link } = await album();
    const answer = await link();
    expect(answer.statusCode).toBe(201);
    const links = answer.json<AlbumDownload>();
    expect(links).toMatchObject({ fileName: 'Static Bloom (2019).zip', sizeBytes: 52 });
    const zip = await get(links.downloadUrl);
    expect(zip.statusCode).toBe(200);
    expect(zip.headers).toMatchObject({
      'content-type': 'application/zip',
      'content-length': String(zip.rawPayload.length),
      'content-disposition': 'attachment; filename="Static Bloom (2019).zip"',
    });
    for (const disc of ['CD1', 'CD2']) {
      expect(zip.body).toContain(`Static Bloom (2019)/${disc}/01 - Song.flac`);
    }
    expect(zip.body.split(content)).toHaveLength(3);
    const head = await get(links.downloadUrl, {}, 'HEAD');
    expect([head.statusCode, head.body]).toEqual([200, '']);
  });

  it('says so before the download starts when a file is missing', async () => {
    const { get, link, folder } = await album();
    const { downloadUrl } = (await link()).json<AlbumDownload>();
    await rm(join(folder, 'CD2', '01 - Song.flac'));
    expect((await link()).statusCode).toBe(404);
    expect((await get(downloadUrl)).statusCode).toBe(404);
  });

  it('takes only its own link, and only for music', async () => {
    const { app, id, film, get, link, links, later, headers } = await album();
    const { downloadUrl } = (await link()).json<AlbumDownload>();
    const { signature } = Object.fromEntries(
      new URL((await links(film.id)).downloadUrl, 'http://x').searchParams,
    );
    const url = `/api/files/albums/${id}/download?signature=`;
    expect((await get(`${url}${String(signature)}`)).statusCode).toBe(401);
    const notMusic = `/api/files/albums/${film.titleId}/links`;
    expect((await app.inject({ method: 'POST', url: notMusic, headers })).statusCode).toBe(404);
    later(linkLifetimeMs + 1000);
    expect((await get(downloadUrl)).statusCode).toBe(401);
  });
});

describe('a game', () => {
  const game = async (options?: StartOptions) => {
    const server = await start(options);
    const { app, database, addFile, library } = server;
    const { id } = database.titles.create({
      ...title,
      title: 'Game 900101',
      mediaType: 'game',
      externalIds: { igdb: '900101' },
    });
    const add = async (...path: string[]) => {
      await mkdir(join(library, ...path.slice(0, -1)), { recursive: true });
      return addFile(join(library, ...path), { titleId: id });
    };
    const release = ['Windows', 'Starfall Drift (2023)', 'Starfall.Drift-GRP'];
    await add(...release, 'setup.exe');
    await add(...release, 'Extras', 'manual.pdf');
    const rom = await add('Nintendo Switch', 'Starfall Drift (2023)', 'starfall.nsp');
    await add('Android', 'Starfall Drift (2023)', 'starfall.apk');
    const link = (platform: string, titleId: string = id) =>
      app.inject({
        method: 'POST',
        url: `/api/files/games/${titleId}/${platform}/links`,
        headers: server.headers,
      });
    return { ...server, id, rom, link };
  };

  it("saves one platform's files as one ZIP, with their folders", async () => {
    const { get, link } = await game();
    const answer = await link('windows');
    expect(answer.statusCode).toBe(201);
    const links = answer.json<GameDownload>();
    expect(links).toMatchObject({
      fileName: 'Starfall Drift (2023) - Windows.zip',
      sizeBytes: 52,
      fileCount: 2,
    });
    const zip = await get(links.downloadUrl);
    expect(zip.statusCode).toBe(200);
    expect(zip.headers['content-length']).toBe(String(zip.rawPayload.length));
    expect(zip.body).toContain('Starfall Drift (2023) - Windows/setup.exe');
    expect(zip.body).toContain('Starfall Drift (2023) - Windows/Extras/manual.pdf');
    expect(zip.body).not.toContain('starfall.nsp');
  });

  it('saves a lone file as it is, so it can resume', async () => {
    const { get, link, rom } = await game();
    const links = (await link('switch')).json<GameDownload>();
    expect(links).toMatchObject({ fileName: 'starfall.nsp', sizeBytes: 26, fileCount: 1 });
    expect(links.downloadUrl).toContain(`/api/files/${rom.id}/download?`);
    const part = await get(links.downloadUrl, { range: 'bytes=20-' });
    expect([part.statusCode, part.body]).toEqual([206, 'uvwxyz']);
  });

  it('saves an APK as a type Android can install', async () => {
    const { get, link } = await game();
    const { downloadUrl, fileName } = (await link('android')).json<GameDownload>();
    const { headers } = await get(downloadUrl);
    expect(fileName).toBe('starfall.apk');
    expect(headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(headers['content-disposition']).toBe('attachment; filename="starfall.apk"');
  });

  it('takes only the link for its own platform, and only for games', async () => {
    const { get, link, id, film } = await game();
    const { downloadUrl } = (await link('windows')).json<GameDownload>();
    const other = downloadUrl.replace('/windows/', '/switch/');
    expect(other).not.toBe(downloadUrl);
    expect((await get(other)).statusCode).toBe(401);
    expect(
      (await get(downloadUrl.replace(/games.*download/, `albums/${id}/download`))).statusCode,
    ).toBe(401);
    expect((await link('ps5')).statusCode).toBe(404);
    expect((await link('windows', film.titleId)).statusCode).toBe(404);
  });
});

describe('without an admin token', () => {
  it('is open like every other route', async () => {
    const { app, film, get, links } = await start({ open: true });
    const answer = await links(film.id);
    expect(answer.fileName).toBe('Amélie (2001).mp4');
    expect((await get(answer.streamUrl)).body).toBe(content);
    // The contract still asks for a signature, but any will do.
    expect((await get(`/api/files/${film.id}/download?signature=x`)).statusCode).toBe(200);
    const info = await app.inject(`/api/files/${film.id}/info`);
    expect(info.statusCode).toBe(200);
  });
});

describe('media info', () => {
  it("reads the file's tracks with ffprobe, given its real path", async () => {
    const paths: string[] = [];
    const run: ProbeRunner = (_command, args) => {
      paths.push(args.at(-1) ?? '');
      return Promise.resolve(probeOutput);
    };
    const { app, film, headers } = await start({ run });
    const response = await app.inject({ url: `/api/files/${film.id}/info`, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      container: 'mp4',
      durationSeconds: 10,
      video: { codec: 'h264', width: 640, height: 360 },
      audio: [{ index: 1, codec: 'aac', channels: 2, language: 'en' }],
      subtitles: [],
    });
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatch(/^file:.*Amélie \(2001\)\.mp4$/);
  });

  it('says when ffprobe is missing or fails, and still streams', async () => {
    const missing = await start({ run: () => Promise.reject(new ProbeMissingError('no')) });
    const url = `/api/files/${missing.film.id}/info`;
    const answer = await missing.app.inject({ url, headers: missing.headers });
    expect(answer.statusCode).toBe(503);
    expect(answer.json<{ title: string }>().title).toMatch(/ffprobe is not installed/);
    const { streamUrl } = await missing.links(missing.film.id);
    expect((await missing.get(streamUrl)).statusCode).toBe(200);

    const failing = await start({ run: () => Promise.reject(new ProbeFailedError('bad')) });
    const failed = await failing.app.inject({
      url: `/api/files/${failing.film.id}/info`,
      headers: failing.headers,
    });
    expect(failed.statusCode).toBe(422);
  });

  it('does not probe a file outside the media folders', async () => {
    let probed = false;
    const run: ProbeRunner = () => {
      probed = true;
      return Promise.resolve(probeOutput);
    };
    const { app, addFile, outside, headers } = await start({ run });
    const outsider = await addFile(join(outside, 'secret.mp4'));
    const response = await app.inject({ url: `/api/files/${outsider.id}/info`, headers });
    expect([response.statusCode, probed]).toEqual([404, false]);
  });
});

describe('magnet links', () => {
  const infoHash = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a';
  const otherHash = 'd'.repeat(40);

  const startWithReleases = async () => {
    const server = await start();
    const { app, database, library, addFile, headers } = server;
    const { id: titleId } = database.titles.create({
      ...title,
      title: 'Grabbed',
      mediaType: 'series',
      externalIds: { tmdb: '5000' },
    });
    const addRelease = (releaseName: string, hash?: string) =>
      database.releases.record({
        titleId,
        parsed: {
          rawTitle: releaseName,
          alternativeTitles: [],
          seasons: [],
          episodes: [],
          absoluteEpisodes: [],
          complete: false,
          audioLanguages: [],
          subtitleLanguages: [],
          languageTokens: [],
          proper: false,
          repack: false,
        },
        releaseName,
        indexerId: '00000000-0000-4000-8000-0000000000aa' as IndexerId,
        downloadUrl: `https://indexer.example/${releaseName}.torrent?apikey=topsecret`,
        sizeBytes: 26,
        categories: [],
        attributes: {},
        ...(hash && { infoHash: hash }),
      });
    const add = (name: string, releaseId?: ReleaseId) =>
      addFile(join(library, name), { titleId, ...(releaseId && { releaseId }) });
    const magnets = async (id: string = titleId, as: Record<string, string> = headers) => {
      const response = await app.inject({ url: `/api/files/titles/${id}/magnets`, headers: as });
      return { status: response.statusCode, body: response.json<{ magnets: FileMagnet[] }>() };
    };
    return { ...server, titleId, addRelease, add, magnets };
  };

  it('gives one link for each torrent, with the files that came from it', async () => {
    const { addRelease, add, magnets } = await startWithReleases();
    const pack = addRelease('Show.S01.1080p', infoHash);
    const first = await add('1.mkv', pack.id);
    const second = await add('2.mkv', pack.id);
    // Not downloaded by ArrHub, and a release whose hash nobody knows.
    await add('3.mkv');
    await add('4.mkv', addRelease('Show.S02.1080p').id);

    const { status, body } = await magnets();
    expect(status).toBe(200);
    expect(body.magnets).toHaveLength(1);
    expect(body.magnets[0]).toMatchObject({
      releaseName: 'Show.S01.1080p',
      fileIds: [first.id, second.id],
    });
    expect(body.magnets[0]?.magnetUri).toMatch(
      `magnet:?xt=urn:btih:${infoHash}&dn=Show.S01.1080p&tr=`,
    );
  });

  it("uses the grab's own link or hash, without an indexer's key", async () => {
    const { database, titleId, addRelease, add, magnets } = await startWithReleases();
    const grab = { titleId, status: 'grabbed' as const };
    const byMagnet = addRelease('A');
    const key = 'https://tracker.example/announce?passkey=topsecret';
    database.grabs.create({
      ...grab,
      releaseId: byMagnet.id,
      infoHash,
      magnetUri: `magnet:?xt=urn:btih:${infoHash}&tr=${encodeURIComponent(key)}`,
    });
    const byFile = addRelease('B');
    const torrentUrl = byFile.downloadUrl;
    database.grabs.create({ ...grab, releaseId: byFile.id, infoHash: otherHash, torrentUrl });
    // A later try that failed before the client had it.
    database.grabs.create({ titleId, status: 'failed', releaseId: byFile.id, torrentUrl });
    await add('1.mkv', byMagnet.id);
    await add('2.mkv', byFile.id);

    const { body } = await magnets();
    expect(body.magnets.map(({ magnetUri }) => magnetUri.split('&')[0])).toEqual([
      `magnet:?xt=urn:btih:${infoHash}`,
      `magnet:?xt=urn:btih:${otherHash}`,
    ]);
    expect(JSON.stringify(body)).not.toContain('topsecret');
  });

  it('is for admins, and only for titles in the library', async () => {
    const { magnets, pairDevice, titleId } = await startWithReleases();
    const member = pairDevice(undefined, { role: 'member', canDownload: true });
    expect((await magnets(titleId, member.headers)).status).toBe(403);
    expect((await magnets('00000000-0000-4000-8000-0000000000bb')).status).toBe(404);
  });
});
