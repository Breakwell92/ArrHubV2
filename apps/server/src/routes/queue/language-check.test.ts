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
    // The release is blocklisted and a new search started, but the files stay for a choice.
    expect(client.calls.filter(({ method }) => method === 'remove')).toEqual([]);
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

  describe('the choices of a failed check', () => {
    const paused = async (audio: string[], threshold?: number) => {
      const { probe } = probing(info(audio));
      const server = await start({ languageCheck: { probe } });
      if (threshold !== undefined) {
        server.database.settings.setLanguage({
          libraryDefault: 'any',
          animeDefault: 'english_preferred',
          confidenceThreshold: threshold,
        });
      }
      server.finish();
      await server.app.importer.poll();
      const [item] = server.database.attention.listOpen(server.title.id);
      if (!item) throw new Error('no item');
      return { ...server, item };
    };
    const removes = (client: { calls: { method: string }[] }) =>
      client.calls.filter(({ method }) => method === 'remove');

    it('keeps it anyway: imports with the verdict and lifts the blocklist', async () => {
      const { app, database, title, grab, item, library } = await paused(['de']);
      const result = await app.failedCheck.keepAnyway(item.id);
      expect(result.status).toBe('imported');
      expect(await readdir(join(library, 'Films', 'Heat (1995)'))).toHaveLength(1);
      expect(database.files.listByTitle(title.id)[0]?.verdict).toMatchObject({
        audioLanguages: ['de'],
        decidingStage: 'downloaded_file_check',
      });
      expect(database.blocklist.list()).toEqual([]);
      expect(database.grabs.get(grab.id)?.status).toBe('grabbed');
    });

    it('searches again: removes the torrent and its data, and searches no more', async () => {
      const { app, database, client, searches, item } = await paused(['de']);
      await app.failedCheck.searchAgain(item.id);
      expect(removes(client)).toEqual([{ method: 'remove', args: [hash, { deleteData: true }] }]);
      expect(database.downloads.list()).toEqual([]);
      expect(database.blocklist.list()).toHaveLength(1);
      expect(searches).toHaveLength(1);
    });

    it('pauses an unsure result without a blocklist, and blocklists only on search again', async () => {
      // Tags give 0.95, so a threshold above it makes the check unsure.
      const { app, database, client, searches, item } = await paused(['de'], 0.99);
      expect(database.blocklist.list()).toEqual([]);
      expect(searches).toEqual([]);
      await app.failedCheck.searchAgain(item.id);
      expect(removes(client)).toEqual([{ method: 'remove', args: [hash, { deleteData: true }] }]);
      expect(database.blocklist.list()).toHaveLength(1);
      expect(searches).toHaveLength(1);
    });

    it('refuses an item that is not a failed check, or whose download is gone', async () => {
      const { app, database, title, item } = await paused(['de']);
      const other = database.attention.create({
        titleId: title.id,
        kind: 'nothing_meets_requirements',
        message: 'Nothing fits',
        offers: [],
      });
      await expect(app.failedCheck.keepAnyway(other.id)).rejects.toMatchObject({
        kind: 'conflict',
      });
      await app.failedCheck.searchAgain(item.id);
      await expect(app.failedCheck.keepAnyway(item.id)).rejects.toMatchObject({
        kind: 'not_found',
      });
    });
  });

  it("counts the name's claim for the release group and the indexer", async () => {
    const parsed = { audioLanguages: ['en' as LanguageCode], languageTokens: ['English'] };
    const right = await start({ languageCheck: probing(info(['en'])), parsed });
    right.finish();
    await right.app.importer.poll();
    expect(right.database.reputation.list()).toEqual([
      expect.objectContaining({ kind: 'indexer', key: right.release.indexerId, correct: 1 }),
      expect.objectContaining({
        kind: 'release_group',
        key: 'GRP',
        claim: 'named_audio',
        wrong: 0,
      }),
    ]);

    const wrong = await start({ languageCheck: probing(info(['de'])), parsed });
    wrong.finish();
    await wrong.app.importer.poll();
    expect(wrong.database.reputation.get('release_group', 'GRP', 'named_audio')).toMatchObject({
      correct: 0,
      wrong: 1,
    });
  });

  it('counts nothing when the name claims no audio', async () => {
    const { app, database, finish } = await start({ languageCheck: probing(info(['de'])) });
    finish();
    await app.importer.poll();
    expect(database.reputation.list()).toEqual([]);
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

    it('uses the address saved in AI settings over the server config', async () => {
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
        // Nothing listens here: only the saved address may be asked.
        config: { speechUrl: 'http://127.0.0.1:9' },
      });
      database.settings.set('ai.speechCheck', { url: `http://127.0.0.1:${String(port)}` });
      finish();
      await app.importer.poll();
      expect(asked).toEqual(['/v1/audio/transcriptions']);
      expect(database.files.listByTitle(title.id)[0]?.verdict).toMatchObject({
        audioLanguages: ['en'],
      });
    });
  });
});
