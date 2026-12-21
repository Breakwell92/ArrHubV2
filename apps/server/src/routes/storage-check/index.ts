import { readFile, realpath, stat } from 'node:fs/promises';
import type { DownloadItemStatus, MediaType } from '@arrhub/contracts';
import { downloadFolders } from '@arrhub/importer';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { attentionListOf } from '../attention/list.js';
import { readSettings } from '../settings/general.js';
import { existingRealPath, linkBreakMessage, linkBreaks, parseMountInfo } from './mounts.js';

export interface StorageCheckOptions {
  /** For tests: the mountinfo text, or undefined where there is none, as on Windows. */
  readMountInfo?: () => Promise<string | undefined>;
  /** For tests: how a folder's real path is found. */
  realpath?: (path: string) => Promise<string>;
  /** For tests: the folders downloads are in, as this server sees them. */
  downloadFolders?: () => string[];
  /** For tests: whether a download folder is still there. */
  exists?: (path: string) => Promise<boolean>;
}

const folderExists = (path: string) =>
  stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  );

const readOwnMountInfo = () => readFile('/proc/self/mountinfo', 'utf8').catch(() => undefined);

const labels: Record<MediaType, string> = {
  film: 'film',
  series: 'series',
  anime: 'anime',
  music: 'music',
  game: 'game',
};

/**
 * Raises Needs attention while a download folder and a library folder are on different mounts, so
 * imports are copied instead of hard-linked. A service's `ReadWritePaths` mounts each folder on its
 * own, so this happens on one disk too. Checked on start and with each `disk_space` event, every 10
 * minutes, which also picks up changed settings and new download folders.
 */
const finished: DownloadItemStatus[] = ['seeding', 'paused', 'complete', 'imported'];

export const createStorageCheckFeature = ({
  readMountInfo = readOwnMountInfo,
  realpath: real = realpath,
  downloadFolders: listDownloads,
  exists = folderExists,
}: StorageCheckOptions = {}): Feature =>
  defineFeature((context) => {
    const { app, database, events, log } = context;
    const attention = attentionListOf(context);

    const check = async () => {
      const text = await readMountInfo();
      if (text === undefined) return;
      const mounts = parseMountInfo(text);
      // Finished downloads only: one still running may be in qBittorrent's temporary folder.
      const downloads =
        listDownloads?.() ?? downloadFolders(database.downloads.list({ statuses: finished }));
      const present = (
        await Promise.all(downloads.map(async (path) => ((await exists(path)) ? [path] : [])))
      ).flat();
      const libraries = readSettings(database).mediaFolders;
      const breaks = linkBreaks(
        await Promise.all(present.map((path) => existingRealPath(path, real))),
        await Promise.all(
          libraries.map(async ({ mediaType, path }) => ({
            path: await existingRealPath(path, real),
            label: labels[mediaType],
          })),
        ),
        mounts,
      );
      const list = attention();
      const message = linkBreakMessage(breaks);
      const open = list.list({ resolved: false, kind: ['hard_links_unavailable'] }).items;
      if (message === undefined) {
        for (const item of open) list.resolve(item.id);
        return;
      }
      // An open item that already says the same isn't announced again.
      if (open.some((item) => item.message === message)) return;
      for (const item of open) list.resolve(item.id);
      log.warn({ breaks }, 'Downloads will be copied into the library, not hard-linked');
      list.raise({ kind: 'hard_links_unavailable', message, offers: [] });
    };

    let running: Promise<void> = Promise.resolve();
    const run = () => {
      running = running.then(check).catch((error: unknown) => {
        log.error({ err: error }, 'Checking for hard links failed');
      });
      return running;
    };

    const stop = events.subscribe(({ event }) => {
      if (event.type === 'disk_space') void run();
    });
    // Once every feature is in, so the item reaches the attention feature's list.
    app.addHook('onReady', (done) => {
      void run();
      done();
    });
    app.addHook('onClose', async () => {
      stop();
      await running;
    });
  });

export default createStorageCheckFeature();
