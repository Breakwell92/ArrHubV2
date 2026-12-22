import { join } from 'node:path';
import { metadataRoutes } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { downloadImage } from './download.js';
import { igdbLifetimeSeconds, imageUrlOf, isIgdbImage, redirectsOf } from './image-address.js';
import { ImageStore } from './image-store.js';
import type { StoredImage } from './image-store.js';

const day = 24 * 60 * 60 * 1000;
const timeoutMs = 15_000;
// What a client may keep. With the 90 days on disk, it stays inside TMDB's 6 months.
const cacheControl = 'public, max-age=2592000, immutable';
// IGDB's images are kept a day at most, here and by the client.
const igdbCacheControl = `public, max-age=${String(igdbLifetimeSeconds)}`;
const hour = 60 * 60 * 1000;

export interface ImagesOptions {
  maxBytes?: number;
  /** For tests. */
  fetch?: typeof fetch;
}

/**
 * Serves the posters the server handed out, from a bounded cache in the data folder, so clients
 * never call a provider. Also prunes the response cache, which every provider shares.
 */
export const createImagesFeature = (options: ImagesOptions = {}): Feature =>
  defineFeature(({ route, app, config, database, jobs, log }) => {
    const store = new ImageStore(join(config.dataDir, 'cache', 'images'), {
      maxBytes: options.maxBytes ?? 500 * 1024 * 1024,
      maxAgeMs: 90 * day,
    });
    // IGDB's images apart, as Twitch's terms allow them a day on disk at most.
    const igdbStore = new ImageStore(join(config.dataDir, 'cache', 'images-igdb'), {
      maxBytes: options.maxBytes ?? 100 * 1024 * 1024,
      maxAgeMs: igdbLifetimeSeconds * 1000,
    });
    const storeOf = (url: URL) => (isIgdbImage(url) ? igdbStore : store);
    const stopping = new AbortController();
    app.addHook('onClose', () => {
      stopping.abort(new Error('the server is stopping'));
    });
    // One download for each image, however many ask for it at once.
    const downloading = new Map<string, Promise<StoredImage>>();

    const fetchImage = (id: string, url: URL, into: ImageStore): Promise<StoredImage> => {
      let download = downloading.get(id);
      if (!download) {
        const signal = AbortSignal.any([stopping.signal, AbortSignal.timeout(timeoutMs)]);
        download = (async () => {
          const image = await downloadImage(url, signal, options.fetch, redirectsOf(url));
          // A full disk shouldn't stop the image being served.
          await into.write(id, image).catch((error: unknown) => {
            log.warn({ err: error }, 'an image could not be kept');
          });
          return image;
        })().finally(() => downloading.delete(id));
        downloading.set(id, download);
      }
      return download;
    };

    route(metadataRoutes.image).handle(async ({ params }, _request, reply) => {
      const { imageId } = params;
      const url = imageUrlOf({ database, config }, imageId) ?? fail(404, 'There is no such image');
      let image: StoredImage;
      const from = storeOf(url);
      try {
        image = (await from.read(imageId)) ?? (await fetchImage(imageId, url, from));
      } catch (error) {
        log.warn({ err: error, host: url.hostname }, 'an image could not be fetched');
        return fail(404, 'The image could not be fetched');
      }
      return reply
        .header('content-type', image.type)
        .header('cache-control', isIgdbImage(url) ? igdbCacheControl : cacheControl)
        .header('x-content-type-options', 'nosniff')
        .send(image.bytes);
    });

    // Hourly, so nothing from IGDB outlives its day by more than an hour.
    jobs.every(hour, {
      name: 'cache.prune',
      run: async ({ log: jobLog }) => {
        jobLog.debug({ removed: database.cache.prune() }, 'pruned the response cache');
        jobLog.debug({ removed: await igdbStore.prune() }, "pruned IGDB's images");
      },
    });
  });

export default createImagesFeature();
