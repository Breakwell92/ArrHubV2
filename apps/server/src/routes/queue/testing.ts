// A server with the queue, history, film library and a fake qBittorrent, for the tests of both.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IndexerIdSchema, InfoHashSchema } from '@arrhub/contracts';
import type { ParsedRelease, SearchTarget, ServerEvent } from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import { grabTag } from '@arrhub/search';
import type { Config } from '../../config/config.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createBlocklistFeature } from '../blocklist/index.js';
import { createDownloadClientFeature } from '../download-client/index.js';
import history from '../history/index.js';
import library from '../library/index.js';
import { generalSettingsKey } from './importer.js';
import { createQueueFeature } from './index.js';
import type { LanguageCheckOptions } from './language-check.js';

export interface QueueServerOptions {
  /** A fake ffprobe, ffmpeg or speech model for the language check. */
  languageCheck?: LanguageCheckOptions;
  /** Adds failure handling, which the language check fails a wrong release through. */
  blocklist?: boolean;
  config?: Partial<Config>;
  /** The release's parsed name, such as audio languages it names. */
  parsed?: Partial<Pick<ParsedRelease, 'audioLanguages' | 'languageTokens'>>;
}

export const hash = InfoHashSchema.parse('5d3f4a2b1c0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a');
const releaseName = 'Heat.1995.1080p.BluRay.x264-GRP';

/**
 * Nothing here reaches the network: qBittorrent is a fake, and the folders are temporary. Without
 * a fake ffprobe, the language check finds none and lets every import through.
 */
export const startQueueServer = async (
  cleanups: (() => unknown)[],
  options: QueueServerOptions = {},
) => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-queue-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const downloads = join(folder, 'downloads');
  const library_ = join(folder, 'library');
  const client = new FakeDownloadClient();
  const searches: SearchTarget[] = [];
  const events: ServerEvent[] = [];
  const searchAgain = (target: SearchTarget) => searches.push(target);
  const server = await createTestApp({
    config: { mediaRoots: [library_], ...options.config },
    features: {
      ...(options.blocklist && { blocklist: createBlocklistFeature({ searchAgain }) }),
      'download-client': createDownloadClientFeature(() => ({
        client,
        vpn: { check: () => Promise.resolve({ ok: true, message: 'Bound', checkedHere: true }) },
      })),
      history,
      library,
      queue: (context) => {
        context.events.subscribe(({ event }) => events.push(event));
        const probe =
          options.languageCheck?.probe ?? (() => Promise.reject(new Error('no ffprobe')));
        return createQueueFeature({ searchAgain }, { ...options.languageCheck, probe })(context);
      },
    },
  });
  const { app, database } = server;
  cleanups.push(() => app.close());

  const send = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const response = await app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    const body: unknown = response.body === '' ? undefined : response.json();
    return { status: response.statusCode, body };
  };
  await send('PATCH', '/api/download-client', { baseUrl: 'http://127.0.0.1:8080' });
  database.settings.set(generalSettingsKey, {
    pathMappings: [{ downloadClientPath: '/data/torrents', serverPath: downloads }],
    mediaFolders: [{ mediaType: 'film', path: join(library_, 'Films') }],
  });

  const title = database.titles.create({
    mediaType: 'film',
    title: 'Heat',
    year: 1995,
    alternativeTitles: [],
    externalIds: { tmdb: '949' },
    monitored: true,
    waitForMatch: false,
  });
  const release = database.releases.record({
    parsed: {
      rawTitle: releaseName,
      title: 'Heat',
      year: 1995,
      alternativeTitles: [],
      seasons: [],
      episodes: [],
      absoluteEpisodes: [],
      complete: false,
      quality: 'bluray-1080p',
      releaseGroup: 'GRP',
      audioLanguages: [],
      subtitleLanguages: [],
      languageTokens: [],
      proper: false,
      repack: false,
      ...options.parsed,
    },
    titleId: title.id,
    releaseName,
    indexerId: IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a'),
    downloadUrl: `magnet:?xt=urn:btih:${hash}`,
    infoHash: hash,
    sizeBytes: 10,
    categories: [2000],
    attributes: {},
  });
  const pick = database.picks.create({
    titleId: title.id,
    releaseId: release.id,
    reason: '1080p BluRay, 10 GB, 40 seeders; the only one with English audio',
    pickedBy: 'ai',
  });
  const grab = database.grabs.create({
    titleId: title.id,
    releaseId: release.id,
    releasePickId: pick.id,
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
  const files = [
    { path: `${releaseName}/${releaseName}.mkv`, sizeBytes: 9 },
    { path: `${releaseName}/${releaseName}.sample.mkv`, sizeBytes: 1 },
  ];
  client.setFiles(hash, files);
  client.update(hash, { torrentName: releaseName, savePath: '/data/torrents', progress: 0.2 });
  for (const file of files) {
    const path = join(downloads, ...file.path.split('/'));
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, 'video');
  }
  const finish = () => {
    client.update(hash, { status: 'seeding', progress: 1, sizeBytes: 10, downloadedBytes: 10 });
  };
  return {
    ...server,
    send,
    client,
    events,
    searches,
    title,
    release,
    grab,
    downloads,
    library: library_,
    finish,
  };
};
