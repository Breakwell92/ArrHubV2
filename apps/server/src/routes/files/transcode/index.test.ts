import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Copy, FileCopies, FileLinks, ServerEvent } from '@arrhub/contracts';
import type { FfmpegRunner } from '@arrhub/media-files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asAdmin, createTestApp } from '../../../testing/app.js';
import { createFilesFeature } from '../index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const probeOutput = JSON.stringify({
  format: { format_name: 'matroska,webm', duration: '100' },
  streams: [
    { index: 0, codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160 },
    { index: 1, codec_type: 'audio', codec_name: 'dts', channels: 6, tags: { language: 'eng' } },
    { index: 2, codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'eng' } },
    { index: 3, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle' },
  ],
});

interface Call {
  args: readonly string[];
  output: string;
  signal: AbortSignal;
  progress: (seconds: number) => void;
  finish: () => void;
}

const start = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-copies-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const library = join(folder, 'library');
  const dataDir = join(folder, 'data');
  await mkdir(library);
  const source = join(library, 'Heat (1995).mkv');
  await writeFile(source, 'the original film');

  const calls: Call[] = [];
  const run: FfmpegRunner = (_command, args, { onOutput, signal }) =>
    new Promise((resolve, reject) => {
      const output = (args.at(-1) ?? '').replace(/^file:/, '');
      writeFileSync(output, 'part');
      signal.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
      calls.push({
        args,
        output,
        signal,
        progress: (seconds) => {
          onOutput(`out_time_us=${String(seconds * 1_000_000)}\nprogress=continue\n`);
        },
        finish: () => {
          writeFileSync(output, 'a smaller copy');
          resolve();
        },
      });
    });

  const events: ServerEvent[] = [];
  const files = createFilesFeature({
    probe: { run: () => Promise.resolve(probeOutput) },
    copies: { run },
  });
  const server = await createTestApp({
    config: { mediaRoots: [library], dataDir },
    features: {
      files: (context) => {
        context.events.subscribe(({ event }) => events.push(event));
        return files(context);
      },
    },
  });
  const { app, database } = server;
  cleanups.push(() => app.close());
  const titleId = database.titles.create({
    title: 'Heat',
    mediaType: 'film',
    externalIds: { tmdb: '949' },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
  }).id;
  const file = database.files.create({ titleId, episodeIds: [], path: source, sizeBytes: 17 });

  const request = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, body?: object) =>
    app.inject({ method, url, headers: asAdmin, ...(body && { payload: body }) });
  const begin = async (body: object) => request('POST', `/api/files/${file.id}/copies`, body);
  const called = async (count: number) => {
    await vi.waitFor(() => {
      expect(calls).toHaveLength(count);
    });
    return calls[count - 1] as Call;
  };
  const copyUrl = (copy: Copy) => `/api/files/${file.id}/copies/${copy.id}`;
  return { ...server, file, source, dataDir, events, calls, request, begin, called, copyUrl };
};

describe('smaller copies', () => {
  it('estimates the size of each copy', async () => {
    const { request, file } = await start();
    const response = await request('GET', `/api/files/${file.id}/copies`);
    expect(response.statusCode).toBe(200);
    const answer = response.json<FileCopies>();
    expect(answer).toMatchObject({ sizeBytes: 17, copies: [] });
    expect(answer.estimates.map(({ height }) => height)).toEqual([720, 1080]);
    const [hd, fullHd] = answer.estimates.map(({ estimatedSizeBytes }) => estimatedSizeBytes);
    expect(hd).toBeGreaterThan(30_000_000);
    expect(fullHd).toBeGreaterThan(hd ?? 0);
  });

  it('converts in the background, sends progress, and saves the copy', async () => {
    const { request, begin, called, events, copyUrl, app, file, source } = await start();
    const started = await begin({ height: 720, audioTrack: 1, subtitleTrack: 2 });
    expect(started.statusCode).toBe(201);
    const copy = started.json<Copy>();
    expect(copy).toMatchObject({
      fileId: file.id,
      height: 720,
      audioTrack: 1,
      subtitleTrack: 2,
      subtitles: 'track',
      status: 'converting',
      fileName: 'Heat (1995) (720p).mp4',
    });
    expect(copy).not.toHaveProperty('downloadUrl');

    const call = await called(1);
    // The server opens the file by its real path. On Windows the temp folder can be a short name,
    // such as RUNNER~1, that the real path spells out in full.
    expect(call.args).toContain(`file:${await realpath(source)}`);
    expect(call.args).toContain('mov_text');
    call.progress(50);
    expect((await request('GET', copyUrl(copy))).json<Copy>().progress).toBe(0.5);
    call.finish();
    await vi.waitFor(async () => {
      expect((await request('GET', copyUrl(copy))).json<Copy>().status).toBe('ready');
    });
    expect(events.filter((event) => event.type === 'copy_progress')).toEqual(
      [
        ['queued', 0],
        ['converting', 0],
        // Progress comes at most once a second, so 0.5 was too soon after the start.
        ['ready', 1],
      ].map(([status, progress]) => ({
        type: 'copy_progress',
        fileId: file.id,
        copyId: copy.id,
        status,
        progress,
      })),
    );

    const ready = (await request('GET', copyUrl(copy))).json<Copy>();
    expect(ready).toMatchObject({ sizeBytes: 14, progress: 1 });
    expect(Date.parse(ready.expiresAt ?? '') - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    const link = ready.downloadUrl ?? '';
    expect(link).toMatch(new RegExp(`^${copyUrl(copy)}/download\\?signature=`));
    const saved = await app.inject(link);
    expect(saved.statusCode).toBe(200);
    expect(saved.body).toBe('a smaller copy');
    expect(saved.headers['content-type']).toBe('application/octet-stream');
    expect(saved.headers['content-disposition']).toContain('Heat (1995) (720p).mp4');
    const part = await app.inject({ url: link, headers: { range: 'bytes=2-8' } });
    expect([part.statusCode, part.body]).toEqual([206, 'smaller']);
    expect((await app.inject(`${copyUrl(copy)}/download?signature=nope`)).statusCode).toBe(401);
    expect(await readFile(source, 'utf8')).toBe('the original film');

    // Asked for again, it is the same copy.
    expect((await begin({ height: 720, audioTrack: 1, subtitleTrack: 2 })).json<Copy>().id).toBe(
      copy.id,
    );
    const listed = (await request('GET', `/api/files/${file.id}/copies`)).json<FileCopies>();
    expect(listed.copies.map(({ id, status }) => [id, status])).toEqual([[copy.id, 'ready']]);
  });

  it('burns picture subtitles in', async () => {
    const { begin, called } = await start();
    const copy = (await begin({ height: 1080, audioTrack: 1, subtitleTrack: 3 })).json<Copy>();
    expect(copy.subtitles).toBe('burned');
    expect((await called(1)).args).toContain('[0:V:0][0:3]overlay,scale=1920:1080[video]');
  });

  it('refuses tracks the file does not have', async () => {
    const { begin, calls } = await start();
    const response = await begin({ height: 720, audioTrack: 2 });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ title: 'The file has no audio track 2' });
    expect((await begin({ height: 480, audioTrack: 1 })).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('cancels a copy, killing ffmpeg and removing what it wrote', async () => {
    const { request, begin, called, copyUrl, dataDir } = await start();
    const copy = (await begin({ height: 720, audioTrack: 1 })).json<Copy>();
    const call = await called(1);
    expect(await readdir(join(dataDir, 'cache', 'copies'))).toEqual([`${copy.id}.part`]);
    expect((await request('DELETE', copyUrl(copy))).statusCode).toBe(204);
    expect(call.signal.aborted).toBe(true);
    expect(await readdir(join(dataDir, 'cache', 'copies'))).toEqual([]);
    expect((await request('GET', copyUrl(copy))).statusCode).toBe(404);
    expect((await request('DELETE', copyUrl(copy))).statusCode).toBe(404);
  });

  it('answers 404 for a copy of another file, or one not ready', async () => {
    const { request, begin, database, file, copyUrl } = await start();
    const copy = (await begin({ height: 720, audioTrack: 1 })).json<Copy>();
    const other = database.files.create({
      titleId: file.titleId,
      episodeIds: [],
      path: '/elsewhere.mkv',
      sizeBytes: 1,
    });
    expect((await request('GET', `/api/files/${other.id}/copies/${copy.id}`)).statusCode).toBe(404);
    // The file's own signed links work for its copies.
    const links = (await request('POST', `/api/files/${file.id}/links`)).json<FileLinks>();
    const query = links.downloadUrl.slice(links.downloadUrl.indexOf('?'));
    const download = await request('GET', `${copyUrl(copy)}/download${query}`);
    expect(download.json()).toMatchObject({ status: 404, title: 'The copy is not ready' });
  });

  it('stops ffmpeg when the server stops', async () => {
    const { app, begin, called } = await start();
    await begin({ height: 720, audioTrack: 1 });
    const call = await called(1);
    await app.close();
    expect(call.signal.aborted).toBe(true);
  });

  it('keeps copies for 7 days unless told otherwise', async () => {
    const { request } = await start();
    const url = '/api/files/copy-settings';
    expect((await request('GET', url)).json()).toEqual({ keepDays: 7, maxCacheGb: 50 });
    const changed = await request('PATCH', url, { keepDays: 2 });
    expect(changed.json()).toEqual({ keepDays: 2, maxCacheGb: 50 });
    expect((await request('GET', url)).json()).toEqual({ keepDays: 2, maxCacheGb: 50 });
    expect((await request('PATCH', url, { keepDays: 0 })).statusCode).toBe(400);
  });
});
