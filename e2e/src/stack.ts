// Playwright's global setup: builds the stack around the two qBittorrents from compose.yaml, and
// returns the teardown. See compose.yaml for how to run it.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { mediaFolders, shareContext, stack } from './context.js';
import { startIndexer } from './indexer.js';
import { WebUi } from './qbittorrent.js';
import { fileNameOf, testReleases } from './releases.js';
import { seedDatabase } from './seed.js';
import { makeTorrent } from './torrent.js';
import { startTracker } from './tracker.js';
import { makeVideo } from './video.js';

const repo = resolve(import.meta.dirname, '../..');

const required = (name: string, path: string) => {
  if (!existsSync(path)) throw new Error(`${name} is missing at ${path}. Run pnpm -w build first.`);
  return path;
};

async function api(path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${stack.serverUrl}${path}`, {
    method,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${path} answered ${String(response.status)}: ${text}`);
  return text === '' ? undefined : (JSON.parse(text) as unknown);
}

async function waitForServer(server: ChildProcess, logPath: string): Promise<void> {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${stack.serverUrl}/api/health`)).ok) return;
    } catch {
      // Not listening yet.
    }
    await sleep(250);
  }
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf8').slice(-4000) : '';
  throw new Error(`The server did not start. The end of its output:\n${log}`);
}

/** A child process with only the settings the stack gives it: no TMDB key, no admin token. */
const serverEnv = (dir: string, mediaDir: string): NodeJS.ProcessEnv => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('ARRHUB_')),
  );
  return {
    ...env,
    ARRHUB_DATA_DIR: join(dir, 'data'),
    ARRHUB_HOST: '127.0.0.1',
    ARRHUB_PORT: new URL(stack.serverUrl).port,
    ARRHUB_MEDIA_ROOTS: mediaDir,
    ARRHUB_LOG_LEVEL: 'debug',
    ...(process.env.ARRHUB_FFPROBE && { ARRHUB_FFPROBE: process.env.ARRHUB_FFPROBE }),
  };
};

export default async function globalSetup(): Promise<() => Promise<void>> {
  const dir = process.env.E2E_DIR;
  if (!dir) throw new Error('Set E2E_DIR to the folder compose.yaml mounts. See e2e/compose.yaml.');
  const serverEntry = required('The built server', join(repo, 'apps/server/dist/index.js'));
  required('The built web UI', join(repo, 'apps/web/dist/index.html'));

  const seedDir = join(dir, 'seed');
  const downloadDir = join(dir, 'downloads');
  const mediaDir = join(dir, 'media');
  for (const folder of [join(dir, 'data'), mediaDir])
    rmSync(folder, { recursive: true, force: true });
  for (const folder of [seedDir, downloadDir, join(dir, 'data')])
    mkdirSync(folder, { recursive: true });
  for (const name of Object.values(mediaFolders))
    mkdirSync(join(mediaDir, name), { recursive: true });

  // One video, under each release's name, with a torrent for each.
  const video = join(dir, 'video.mkv');
  makeVideo(video);
  const announce = `http://${stack.gateway}:${String(stack.trackerPort)}/announce`;
  const releases = Object.values(testReleases);
  const listings = releases.map((release) => {
    const path = join(seedDir, fileNameOf(release));
    copyFileSync(video, path);
    const torrent = makeTorrent(fileNameOf(release), readFileSync(path), announce);
    return {
      name: release.releaseName,
      category: release.category,
      sizeBytes: release.listedBytes,
      infoHash: torrent.infoHash,
      file: torrent.file,
    };
  });

  const stops: (() => Promise<void>)[] = [];
  const teardown = async () => {
    for (const stop of stops.reverse()) {
      await stop().catch((error: unknown) => {
        console.error(error);
      });
    }
  };
  try {
    // On every address, so the containers reach it through their network's gateway.
    const tracker = await startTracker([stack.seederPeer], {
      host: '0.0.0.0',
      port: stack.trackerPort,
    });
    stops.push(async () => {
      console.log(`The tracker had ${String(tracker.announces())} announces`);
      await tracker.close();
    });

    const seeder = new WebUi(stack.seeder, stack.login.username, stack.login.password);
    const downloader = new WebUi(stack.downloader, stack.login.username, stack.login.password);
    await Promise.all([seeder.signIn(), downloader.signIn()]);
    if ((await downloader.torrents()).length > 0) {
      throw new Error('The downloading qBittorrent has torrents, so it is not a throwaway');
    }
    for (const listing of listings) await seeder.addSeeding(listing.name, listing.file, '/seed');
    await seeder.waitForSeeding(listings.map(({ infoHash }) => infoHash));

    const indexer = await startIndexer(listings);
    stops.push(indexer.close);

    const titles = seedDatabase(join(dir, 'data', 'arrhub.db'), releases);
    const logPath = join(dir, 'server.log');
    const output = openSync(logPath, 'w');
    const server = spawn(process.execPath, [serverEntry], {
      cwd: repo,
      env: serverEnv(dir, mediaDir),
      stdio: ['ignore', output, output],
    });
    stops.push(async () => {
      if (server.exitCode !== null) return;
      const exited = new Promise((done) => server.once('exit', done));
      server.kill('SIGTERM');
      await Promise.race([exited, sleep(10_000)]);
    });
    await waitForServer(server, logPath);

    await api('/api/download-client', 'PATCH', {
      baseUrl: stack.downloader,
      username: stack.login.username,
      password: stack.login.password,
      categories: { film: 'arrhub-films', series: 'arrhub-series', anime: 'arrhub-anime' },
    });
    const check = (await api('/api/download-client/test', 'POST', {})) as { ok: boolean };
    if (!check.ok) throw new Error(`The server can't reach qBittorrent: ${JSON.stringify(check)}`);
    await api('/api/indexers', 'POST', {
      name: 'ArrHub e2e',
      kind: 'torznab',
      baseUrl: indexer.url,
      enabled: true,
      priority: 1,
      minSeeders: 1,
      useFlareSolverr: false,
    });
    // Nothing but the fake indexer may ever be searched.
    const indexers = (await api('/api/indexers')) as { items: { baseUrl: string }[] };
    const origins = indexers.items.map(({ baseUrl }) => new URL(baseUrl).origin);
    if (origins.length !== 1 || origins[0] !== indexer.url) {
      throw new Error(`The server has other indexers: ${JSON.stringify(indexers.items)}`);
    }
    await api('/api/settings', 'PATCH', {
      mediaFolders: releases.map(({ mediaType }) => ({
        mediaType,
        path: join(mediaDir, mediaFolders[mediaType as keyof typeof mediaFolders]),
      })),
      // qBittorrent saves to /downloads, which is downloadDir here.
      pathMappings: [{ downloadClientPath: '/downloads', serverPath: downloadDir }],
    });

    shareContext({ dir, mediaDir, titles });
    return teardown;
  } catch (error) {
    await teardown();
    throw error;
  }
}
