import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { LanguageCode, MediaInfo } from '@arrhub/contracts';
import type { FileProbe } from '@arrhub/language';
import { ProbeMissingError } from '@arrhub/media-files';
import { afterEach, describe, expect, it } from 'vitest';
import { hash, startQueueServer } from './testing.js';
import type { QueueServerOptions } from './testing.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const info = (audio: (string | undefined)[], subtitles: string[] = []): MediaInfo => ({
  container: 'mkv',
  durationSeconds: 6000,
  audio: audio.map((language, index) => ({
    index: index + 1,
    codec: 'ac3',
    channels: 6,
    ...(language && { language: language as LanguageCode }),
  })),
  subtitles: subtitles.map((language, index) => ({
    index: 10 + index,
    codec: 'subrip',
    language: language as LanguageCode,
  })),
});

/** A fake ffprobe: every file has the same tracks. */
const probing = (media: MediaInfo) => {
  const paths: string[] = [];
  const probe: FileProbe = (path) => {
    paths.push(path);
    return Promise.resolve(media);
  };
  return { probe, paths };
};

/** Listens on the first free port of 4360 to 4369 on loopback, the range kept for these tests. */
async function listenOnTestPort(server: Server): Promise<number> {
  for (let port = 4360; port <= 4369; port += 1) {
    const bound = await new Promise<boolean>((resolve) => {
      const onError = () => {
        resolve(false);
      };
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError);
        resolve(true);
      });
    });
    if (bound) return port;
  }
  throw new Error('No free port between 4360 and 4369');
}

/** The film wants English audio. */
const start = async (options: QueueServerOptions) => {
  const server = await startQueueServer(cleanups, { blocklist: true, ...options });
  server.database.titles.update(server.title.id, { languagePreference: 'english_required' });
  return server;
};

describe('the language check at import', () => {
  it('imports a right file and stores the verdict on it', async () => {
    const { probe, paths } = probing(info(['en'], ['en']));
    const { app, database, finish, title, downloads } = await start({ languageCheck: { probe } });
    finish();
    await app.importer.poll();
    expect(paths).toEqual([
      join(downloads, 'Heat.1995.1080p.BluRay.x264-GRP', 'Heat.1995.1080p.BluRay.x264-GRP.mkv'),
    ]);
    const [file] = database.files.listByTitle(title.id);
    expect(file?.verdict).toMatchObject({
      audioLanguages: ['en'],
      subtitleLanguages: ['en'],
      decidingStage: 'downloaded_file_check',
    });
    expect(
      database.history.list({ limit: 50, titleId: title.id }).map(({ type }) => type),
    ).toContain('language_check_passed');
  });

  it('pauses a wrong file, blocklists it, searches again and asks', async () => {
    const { probe } = probing(info(['de']));
    const { app, database, client, finish, title, grab, release, events, searches, library } =
      await start({ languageCheck: { probe } });
    finish();
    await app.importer.poll();

    // Nothing reaches the library.
    await expect(readdir(join(library, 'Films'))).rejects.toThrow();
    expect(database.files.listByTitle(title.id)).toEqual([]);
    const [item] = database.downloads.list();
    expect(database.imports.get(item?.id ?? ('' as never))).toMatchObject({
      heldReason: expect.stringMatching(/^The file has German audio/) as unknown,
    });
    // failRelease: the torrent is removed, the release blocklisted, and a new search started.
    expect(client.calls).toContainEqual({ method: 'remove', args: [hash, { deleteData: true }] });
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ releaseId: release.id, reason: 'bad_language' }),
    ]);
    expect(searches).toEqual([{ titleId: title.id }]);
    expect(database.grabs.get(grab.id)?.status).toBe('failed');
    // The group's mistake is in the history.
    expect(database.history.list({ limit: 50, titleId: title.id })).toContainEqual(
      expect.objectContaining({
        type: 'language_check_failed',
        message: expect.stringMatching(/Wrong claim by GRP$/) as unknown,
      }),
    );
    // Needs attention offers search again or keep anyway.
    expect(database.attention.listOpen(title.id)).toEqual([
      expect.objectContaining({ kind: 'failed_check', releaseId: release.id }),
    ]);
    expect(events.map(({ type }) => type)).toEqual(
      expect.arrayContaining(['language_check', 'attention_added']),
    );
  });

  it('lets imports through when ffprobe is missing', async () => {
    const probe: FileProbe = () => Promise.reject(new ProbeMissingError('ffprobe was not found'));
    const { app, database, finish, title } = await start({ languageCheck: { probe } });
    finish();
    await app.importer.poll();
    const [file] = database.files.listByTitle(title.id);
    expect(file).toBeDefined();
    expect(file?.verdict).toBeUndefined();
  });

  // Requests on this machine can be slow while other suites run.
  describe('with a speech model configured', { timeout: 20_000 }, () => {
    let server: Server | undefined;
    afterEach(async () => {
      server?.closeAllConnections();
      await new Promise((resolve) => {
        if (server) server.close(resolve);
        else resolve(undefined);
      });
    });

    it('asks it about untagged audio', async () => {
      const asked: string[] = [];
      server = createServer((request, response) => {
        asked.push(request.url ?? '');
        request.resume();
        request.on('end', () => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ language: 'english', text: '...' }));
        });
      });
      const port = await listenOnTestPort(server);
      const { probe } = probing(info([undefined]));
      const sampler = () =>
        Promise.resolve({
          bytes: new Uint8Array([1]),
          fileName: 'sample.wav',
          mimeType: 'audio/wav',
        });
      const { app, database, finish, title } = await start({
        languageCheck: { probe, sampler },
        config: { speechUrl: `http://127.0.0.1:${String(port)}` },
      });
      finish();
      await app.importer.poll();
      expect(asked).toEqual(['/v1/audio/transcriptions']);
      expect(database.files.listByTitle(title.id)[0]?.verdict).toMatchObject({
        audioLanguages: ['en'],
        confidence: 0.85,
      });
    });
  });
});
