import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  LanguageCode,
  LanguageVerdict,
  MediaInfo,
  ServerEvent,
  Title,
  TitleId,
} from '@arrhub/contracts';
import { openMemoryDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultLanguageSettings } from '../preferences/preferences.js';
import { DownloadedFileStage } from '../stages/postcheck/postcheck-stage.js';
import type { SpeechLanguageId } from '../stages/postcheck/speech.js';
import { libraryFileCheck } from './file-check.js';
import { LibraryScan } from './scan.js';
import type { LibraryScanDeps } from './scan.js';
import { acceptedFilesKey, AcceptedFilesSchema, libraryScanKey } from './state.js';
import { throttleSpeech } from './throttle.js';

const at = '2026-12-21T10:00:00.000Z';
const code = (value: string) => value as LanguageCode;

const info = (audio: (string | undefined)[], subtitles: string[] = []): MediaInfo => ({
  container: 'mkv',
  durationSeconds: 1440,
  audio: audio.map((language, index) => ({
    index: index + 1,
    codec: 'aac',
    channels: 2,
    ...(language && { language: code(language) }),
  })),
  subtitles: subtitles.map((language, index) => ({
    index: 10 + index,
    codec: 'ass',
    language: code(language),
  })),
});

type NewAttention = Parameters<LibraryScanDeps['attention']['raise']>[0];

/**
 * A library in memory, with a fake ffprobe that knows each path's tracks and fails for any other,
 * and a fake clock and pause. Rechecks and Needs attention are lists.
 */
function library(database: Database = openMemoryDatabase()) {
  const media = new Map<string, MediaInfo>();
  const probed: string[] = [];
  let onProbe: ((path: string) => void) | undefined;
  const stage = (speech?: SpeechLanguageId) =>
    new DownloadedFileStage({
      probe: (path) => {
        probed.push(path);
        onProbe?.(path);
        const found = media.get(path);
        return found ? Promise.resolve(found) : Promise.reject(new Error(`No such file: ${path}`));
      },
      speech: () =>
        speech && {
          model: speech,
          sampler: () =>
            Promise.resolve({ bytes: new Uint8Array(1), fileName: 'a.wav', mimeType: 'audio/wav' }),
        },
      now: () => new Date(at),
    });
  const sleeps: number[] = [];
  const rechecks: TitleId[] = [];
  const raised: NewAttention[] = [];
  const resolved: TitleId[] = [];
  const events: ServerEvent[] = [];
  let externalId = 0;

  const scanner = (overrides: Partial<LibraryScanDeps> = {}) =>
    new LibraryScan({
      store: database,
      check: libraryFileCheck(stage()),
      settings: () => database.settings.getLanguage() ?? defaultLanguageSettings,
      rechecks: {
        next: () => rechecks[0],
        finish: (titleId) => {
          const index = rechecks.indexOf(titleId);
          if (index >= 0) rechecks.splice(index, 1);
        },
        count: () => rechecks.length,
      },
      attention: {
        raise: (item) => raised.push(item),
        resolve: (titleId) => resolved.push(titleId),
      },
      events: { publish: (event) => events.push(event) },
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      now: () => new Date(at),
      ...overrides,
    });

  const addFilm = (name: string, path: string, audio: string[], extra: Partial<Title> = {}) => {
    const title = database.titles.create({
      mediaType: 'film',
      title: name,
      externalIds: { tmdb: String((externalId += 1)) },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      languagePreference: 'english_required',
      ...extra,
    });
    media.set(path, info(audio));
    const file = database.files.create({
      titleId: title.id,
      episodeIds: [],
      path,
      sizeBytes: 1000,
    });
    return { title, file };
  };

  const addSeries = (name: string, episodes: { path: string; audio: string[] }[]) => {
    const title = database.titles.create({
      mediaType: 'anime',
      title: name,
      externalIds: { anilist: String((externalId += 1)) },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      languagePreference: 'english_required',
    });
    database.seasons.upsert(title.id, [
      { seasonNumber: 1, monitored: true, episodeCount: episodes.length },
    ]);
    const stored = database.episodes.upsert(
      title.id,
      episodes.map((_, index) => ({ seasonNumber: 1, episodeNumber: index + 1, monitored: true })),
    );
    const files = episodes.map(({ path, audio }, index) => {
      media.set(path, info(audio, ['en']));
      return database.files.create({
        titleId: title.id,
        episodeIds: [stored[index]?.id ?? ('' as never)],
        path,
        sizeBytes: 500,
      });
    });
    return { title, files, episodes: stored };
  };

  return {
    database,
    media,
    probed,
    sleeps,
    rechecks,
    raised,
    resolved,
    events,
    stage,
    scanner,
    addFilm,
    addSeries,
    onProbe: (listener: (path: string) => void) => {
      onProbe = listener;
    },
    /** As if the last whole-library scan ended just now, so none is due. */
    scannedJustNow: () => {
      database.settings.set(libraryScanKey, { lastFinishedAt: at });
    },
  };
}

const verdictOf = (database: Database, titleId: TitleId): (LanguageVerdict | undefined)[] =>
  database.files.listByTitle(titleId).map(({ verdict }) => verdict);

describe('LibraryScan over the whole library', () => {
  it('reads every file once, stores its verdict and asks about the wrong ones', async () => {
    const lib = library();
    const right = lib.addFilm('Heat', '/media/films/Heat.mkv', ['en']);
    const wrong = lib.addFilm('Das Boot', '/media/films/Das Boot.mkv', ['de']);
    const anime = lib.addSeries('Frieren', [
      { path: '/media/anime/Frieren 01.mkv', audio: ['en', 'ja'] },
      { path: '/media/anime/Frieren 02.mkv', audio: ['ja'] },
    ]);

    await lib.scanner().run();

    expect([...lib.probed].sort()).toEqual([
      '/media/anime/Frieren 01.mkv',
      '/media/anime/Frieren 02.mkv',
      '/media/films/Das Boot.mkv',
      '/media/films/Heat.mkv',
    ]);
    expect(verdictOf(lib.database, right.title.id)).toEqual([
      expect.objectContaining({ audioLanguages: ['en'], decidingStage: 'downloaded_file_check' }),
    ]);
    expect(
      verdictOf(lib.database, anime.title.id).map((verdict) => verdict?.audioLanguages),
    ).toEqual([['en', 'ja'], ['ja']]);
    expect(lib.raised).toHaveLength(2);
    expect(lib.raised).toContainEqual(
      expect.objectContaining({
        titleId: wrong.title.id,
        kind: 'library_mismatch',
        message:
          "A file in the library doesn't meet the language preference. The file has German audio and no subtitles, but English audio is wanted",
        offers: [],
      }),
    );
    expect(lib.raised).toContainEqual(
      expect.objectContaining({
        titleId: anime.title.id,
        kind: 'library_mismatch',
        message:
          "A file in the library doesn't meet the language preference. S01E02: the file has Japanese audio and English subtitles, but English audio is wanted",
      }),
    );
    expect(lib.resolved).toEqual([right.title.id]);
    // Each file's outcome is announced.
    const checks = lib.events.filter((event) => event.type === 'language_check');
    expect(checks).toHaveLength(4);
    expect(checks).toContainEqual(
      expect.objectContaining({ titleId: wrong.title.id, fileId: wrong.file.id, passed: false }),
    );
    expect(checks).toContainEqual(
      expect.objectContaining({ titleId: right.title.id, fileId: right.file.id, passed: true }),
    );
  });

  it('judges files checked before by their verdict, without reading them again', async () => {
    const lib = library();
    const { title } = lib.addFilm('Das Boot', '/media/films/Das Boot.mkv', ['de']);
    await lib.scanner().run();
    expect(lib.probed).toHaveLength(1);
    expect(lib.raised).toHaveLength(1);

    // Not due for a week.
    lib.probed.length = 0;
    await lib.scanner().run();
    expect(lib.probed).toEqual([]);
    expect(lib.raised).toHaveLength(1);

    // Asked for, it judges the stored verdict against today's preference, without reading.
    lib.database.titles.update(title.id, { languagePreference: 'any' });
    const scan = lib.scanner();
    scan.requestLibraryScan();
    await scan.run();
    expect(lib.probed).toEqual([]);
    expect(lib.resolved).toEqual([title.id]);
  });

  it('scans again once a week has passed', async () => {
    const lib = library();
    lib.addFilm('Heat', '/media/films/Heat.mkv', ['en']);
    await lib.scanner().run();
    const later = new Date(Date.parse(at) + 7 * 24 * 60 * 60_000);
    const status = lib.scanner({ now: () => later });
    await status.run();
    expect(status.status().lastFinishedAt).toBe(later.toISOString());
  });

  it("doesn't read the files of a title that takes any language", async () => {
    const lib = library();
    const { title } = lib.addFilm('Flow', '/media/films/Flow.mkv', ['lv'], {
      languagePreference: 'any',
    });
    await lib.scanner().run();
    expect(lib.probed).toEqual([]);
    expect(lib.raised).toEqual([]);
    expect(lib.resolved).toEqual([title.id]);
  });

  it('counts a file it cannot read, leaves it unjudged and goes on', async () => {
    const lib = library();
    const gone = lib.addFilm('Heat', '/media/films/Heat.mkv', ['en']);
    lib.media.delete('/media/films/Heat.mkv');
    lib.addFilm('Ronin', '/media/films/Ronin.mkv', ['en']);
    const failed: number[] = [];
    const scan: LibraryScan = lib.scanner({
      attention: {
        raise: () => undefined,
        resolve: () => failed.push(scan.status().library?.failed ?? -1),
      },
    });
    await scan.run();
    expect(lib.probed).toHaveLength(2);
    expect(verdictOf(lib.database, gone.title.id)).toEqual([undefined]);
    expect(failed.at(-1)).toBe(1);
    expect(failed).toHaveLength(2);
  });
});

describe('LibraryScan throttling', () => {
  it('reads one file at a time, with a pause between files it reads', async () => {
    const lib = library();
    lib.addFilm('A', '/media/films/A.mkv', ['en']);
    lib.addFilm('B', '/media/films/B.mkv', ['en']);
    lib.addFilm('C', '/media/films/C.mkv', ['en']);
    let reading = 0;
    let most = 0;
    const check = libraryFileCheck(lib.stage());
    await lib
      .scanner({
        pauseMs: 2_500,
        check: async (...args) => {
          reading += 1;
          most = Math.max(most, reading);
          try {
            return await check(...args);
          } finally {
            reading -= 1;
          }
        },
      })
      .run();
    expect(most).toBe(1);
    expect(lib.sleeps).toEqual([2_500, 2_500]);

    // Files checked before need no reading, so no pause.
    lib.sleeps.length = 0;
    const scan = lib.scanner();
    scan.requestLibraryScan();
    await scan.run();
    expect(lib.sleeps).toEqual([]);
  });

  it('keeps the speech model to one sample at a time, with a gap', async () => {
    let clock = 0;
    const waits: number[] = [];
    const heard: number[] = [];
    const model: SpeechLanguageId = {
      identify: () => {
        heard.push(clock);
        clock += 1_000;
        return Promise.resolve(code('ja'));
      },
    };
    const throttled = throttleSpeech(model, {
      gapMs: 30_000,
      now: () => clock,
      sleep: (ms) => {
        waits.push(ms);
        clock += ms;
        return Promise.resolve();
      },
    });
    const sample = { bytes: new Uint8Array(1), fileName: 'a.wav', mimeType: 'audio/wav' };
    await Promise.all([throttled.identify(sample), throttled.identify(sample)]);
    clock += 50_000;
    await throttled.identify(sample);
    expect(heard).toEqual([0, 31_000, 82_000]);
    expect(waits).toEqual([30_000]);
  });

  it('uses the throttled speech model for untagged audio', async () => {
    const lib = library();
    const { title } = lib.addFilm('Spirited Away', '/media/films/Spirited Away.mkv', []);
    lib.media.set('/media/films/Spirited Away.mkv', info([undefined]));
    const asked: string[] = [];
    const speech = throttleSpeech(
      {
        identify: () => {
          asked.push('sample');
          return Promise.resolve(code('ja'));
        },
      },
      { gapMs: 60_000, sleep: () => Promise.resolve() },
    );
    await lib.scanner({ check: libraryFileCheck(lib.stage(speech)) }).run();
    expect(asked).toEqual(['sample']);
    expect(verdictOf(lib.database, title.id)).toEqual([
      expect.objectContaining({ audioLanguages: ['ja'] }),
    ]);
    expect(lib.raised).toEqual([expect.objectContaining({ titleId: title.id })]);
  });
});

describe('LibraryScan resuming', () => {
  it('carries on after a restart from the file it was on', async () => {
    const database = openMemoryDatabase();
    const first = library(database);
    first.addSeries('Frieren', [
      { path: '/media/anime/Frieren 01.mkv', audio: ['en'] },
      { path: '/media/anime/Frieren 02.mkv', audio: ['en'] },
      { path: '/media/anime/Frieren 03.mkv', audio: ['ja'] },
    ]);
    first.addFilm('Heat', '/media/films/Heat.mkv', ['en']);
    const stopping = new AbortController();
    first.onProbe(() => {
      if (first.probed.length === 2) stopping.abort(new Error('the server is stopping'));
    });
    await expect(first.scanner().run({ signal: stopping.signal })).rejects.toThrow(
      'the server is stopping',
    );
    const read = [...first.probed];
    expect(read).toHaveLength(2);

    // A new server on the same database.
    const second = library(database);
    for (const [path, media] of first.media) second.media.set(path, media);
    const scan = second.scanner();
    expect(scan.status().library).toMatchObject({ checked: 2, total: 4 });
    await scan.run();
    expect(second.probed).toHaveLength(2);
    expect([...read, ...second.probed].sort()).toEqual([
      '/media/anime/Frieren 01.mkv',
      '/media/anime/Frieren 02.mkv',
      '/media/anime/Frieren 03.mkv',
      '/media/films/Heat.mkv',
    ]);
    expect(scan.status().library).toBeUndefined();
    expect(scan.status().lastFinishedAt).toBe(at);
  });
});

describe('LibraryScan re-checks', () => {
  it('drains re-check requests by reading every file of the title again', async () => {
    const lib = library();
    const { title } = lib.addSeries('Frieren', [
      { path: '/media/anime/Frieren 01.mkv', audio: ['en'] },
      { path: '/media/anime/Frieren 02.mkv', audio: ['en'] },
    ]);
    const other = lib.addFilm('Heat', '/media/films/Heat.mkv', ['en']);
    await lib.scanner().run();
    lib.probed.length = 0;

    // The second episode turns out to be Japanese only.
    lib.media.set('/media/anime/Frieren 02.mkv', info(['ja'], ['en']));
    lib.rechecks.push(title.id);
    const scan = lib.scanner();
    expect(scan.status().waitingTitles).toBe(1);
    await scan.run();
    expect(lib.probed).toEqual(['/media/anime/Frieren 01.mkv', '/media/anime/Frieren 02.mkv']);
    expect(lib.rechecks).toEqual([]);
    expect(scan.status().waitingTitles).toBe(0);
    expect(lib.raised).toEqual([expect.objectContaining({ titleId: title.id })]);
    expect(verdictOf(lib.database, other.title.id)).toHaveLength(1);
  });

  it('scans just the one title when no library scan is due', async () => {
    const lib = library();
    const { title } = lib.addFilm('Das Boot', '/media/films/Das Boot.mkv', ['de']);
    lib.addFilm('Heat', '/media/films/Heat.mkv', ['en']);
    lib.scannedJustNow();
    lib.rechecks.push(title.id);
    await lib.scanner().run();
    expect(lib.probed).toEqual(['/media/films/Das Boot.mkv']);
    expect(lib.raised).toEqual([expect.objectContaining({ titleId: title.id })]);
  });

  it('finishes the request of a title that is gone', async () => {
    const lib = library();
    lib.scannedJustNow();
    lib.rechecks.push('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a03' as TitleId);
    await lib.scanner().run();
    expect(lib.rechecks).toEqual([]);
  });
});

describe('LibraryScan answers', () => {
  it('keeps a file the user chose to keep, and stops asking about it', async () => {
    const lib = library();
    const { title, file } = lib.addFilm('Das Boot', '/media/films/Das Boot.mkv', ['de']);
    await lib.scanner().run();
    expect(lib.raised).toHaveLength(1);

    const scan = lib.scanner();
    expect(scan.keep(title.id).map(({ id }) => id)).toEqual([file.id]);
    expect(lib.database.settings.get(acceptedFilesKey, AcceptedFilesSchema)).toEqual([
      { mediaFileId: file.id, sizeBytes: 1000, acceptedAt: at },
    ]);
    expect(scan.mismatches(title.id)).toEqual([]);

    // Neither the next library scan nor a re-check asks again.
    scan.requestLibraryScan();
    lib.rechecks.push(title.id);
    await scan.run();
    expect(lib.raised).toHaveLength(1);
    expect(lib.resolved).toEqual([title.id, title.id]);

    // A different file at the same path is a new question.
    lib.database.files.update(file.id, { sizeBytes: 2000 });
    lib.rechecks.push(title.id);
    await scan.run();
    expect(lib.raised).toHaveLength(2);
  });

  it('searches for each wrong episode, or the film', async () => {
    const lib = library();
    const film = lib.addFilm('Das Boot', '/media/films/Das Boot.mkv', ['de']);
    const anime = lib.addSeries('Frieren', [
      { path: '/media/anime/Frieren 01.mkv', audio: ['ja'] },
      { path: '/media/anime/Frieren 02.mkv', audio: ['en'] },
      { path: '/media/anime/Frieren 03.mkv', audio: ['ja'] },
    ]);
    const right = lib.addFilm('Heat', '/media/films/Heat.mkv', ['en']);
    const scan = lib.scanner();
    await scan.run();
    expect(scan.replacementTargets(film.title.id)).toEqual([{ titleId: film.title.id }]);
    expect(scan.replacementTargets(anime.title.id)).toEqual([
      { titleId: anime.title.id, episodeId: anime.episodes[0]?.id },
      { titleId: anime.title.id, episodeId: anime.episodes[2]?.id },
    ]);
    expect(scan.replacementTargets(right.title.id)).toEqual([]);
    expect(lib.raised.find(({ titleId }) => titleId === anime.title.id)?.message).toBe(
      "2 files in the library don't meet the language preference. S01E01: the file has Japanese audio and English subtitles, but English audio is wanted",
    );
  });
});

describe('LibraryScan and the files themselves', () => {
  const folders: string[] = [];
  afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
  });

  it('never moves, renames or deletes a file, even one in an old Radarr folder', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'arrhub-library-scan-'));
    folders.push(folder);
    // As imported read-only from Radarr: the file stays in Radarr's folder.
    const path = join(folder, 'radarr', 'Das Boot (1981).mkv');
    await mkdir(join(folder, 'radarr'));
    await writeFile(path, 'not really a film');
    const lib = library();
    const { title, file } = lib.addFilm('Das Boot', path, ['de']);

    const scan = lib.scanner();
    await scan.run();
    scan.keep(title.id);
    lib.rechecks.push(title.id);
    await scan.run();

    expect(await readdir(join(folder, 'radarr'))).toEqual(['Das Boot (1981).mkv']);
    expect(await readFile(path, 'utf8')).toBe('not really a film');
    expect(lib.database.files.listByTitle(title.id)).toEqual([
      expect.objectContaining({ id: file.id, path, sizeBytes: 1000 }),
    ]);
  });
});

describe('LibraryScan status', () => {
  it('shows the progress of the library scan while it runs', async () => {
    const lib = library();
    lib.addFilm('A', '/media/films/A.mkv', ['en']);
    lib.addFilm('B', '/media/films/B.mkv', ['de']);
    lib.addFilm('C', '/media/films/C.mkv', ['en']);
    const scan = lib.scanner();
    expect(scan.status()).toEqual({ running: false, waitingTitles: 0 });
    const seen: unknown[] = [];
    lib.onProbe(() => seen.push(scan.status()));
    await scan.run();
    expect(seen).toEqual(
      [0, 1, 2].map((checked) => ({
        running: true,
        library: expect.objectContaining({
          checked,
          total: 3,
          failed: 0,
          startedAt: at,
        }) as unknown,
        titleId: expect.any(String) as unknown,
        waitingTitles: 0,
      })),
    );
    expect(scan.status()).toEqual({ running: false, waitingTitles: 0, lastFinishedAt: at });
  });

  it('counts the wrong files it found', async () => {
    const lib = library();
    lib.addFilm('A', '/media/films/A.mkv', ['de']);
    lib.addFilm('B', '/media/films/B.mkv', ['en']);
    const seen: number[] = [];
    const scan: LibraryScan = lib.scanner({
      attention: {
        raise: () => seen.push(scan.status().library?.mismatches ?? -1),
        resolve: () => undefined,
      },
    });
    await scan.run();
    expect(seen).toEqual([1]);
  });
});
