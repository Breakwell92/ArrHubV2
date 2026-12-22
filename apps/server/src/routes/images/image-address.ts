import { createHash } from 'node:crypto';
import type { Database } from '@arrhub/db';
import { defaultImageUrl } from '@arrhub/metadata-tmdb';
import { z } from 'zod';
import type { Config } from '../../config/config.js';

const namespace = 'images';
const day = 24 * 60 * 60;
// TMDB's terms allow 6 months at most. An address handed out again lives on.
const lifetimeSeconds = 180 * day;
/** IGDB's host. Twitch's terms allow its content a day's cache at most, its images included. */
export const igdbImageHost = 'images.igdb.com';
/** How long an IGDB image, or its address, is kept, in seconds. */
export const igdbLifetimeSeconds = day;

/** Whether the image is IGDB's, and so kept for a day at most. */
export const isIgdbImage = (url: URL): boolean => url.hostname === igdbImageHost;

/** The database, and the TMDB image address from the configuration. */
export interface ImageSources {
  database: Database;
  config: Pick<Config, 'tmdbImageUrl'>;
}

/** The only images the server fetches, by host and path, besides TMDB's. Add a provider's here. */
const knownImages: readonly { host: string; path: RegExp }[] = [
  {
    host: 's4.anilist.co',
    // Covers and banners, and the photos of characters and staff.
    path: /^\/file\/anilistcdn\/(?:media\/anime\/(?:cover\/(?:extraLarge|large|medium|small)|banner)|(?:character|staff)\/(?:large|medium))\/[\w-]+\.(?:jpe?g|png|webp)$/i,
  },
  {
    host: igdbImageHost,
    // Game covers and screenshots, in IGDB's named sizes.
    path: /^\/igdb\/image\/upload\/t_[a-z_0-9]+\/[\w-]+\.(?:jpe?g|png|webp)$/i,
  },
  {
    host: 'coverartarchive.org',
    // Album covers, by release or release group: an image by its id, or the front cover, in the
    // archive's sizes. The archive answers with a redirect to the Internet Archive.
    path: /^\/release(?:-group)?\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\/(?:\d+(?:-(?:250|500|1200))?\.(?:jpe?g|png|webp)|front(?:-(?:250|500|1200))?)$/i,
  },
];

/** The Internet Archive, over https, where the Cover Art Archive keeps its images. */
const isInternetArchive = (url: URL): boolean =>
  url.protocol === 'https:' &&
  !url.port &&
  !url.username &&
  !url.password &&
  (url.hostname === 'archive.org' || url.hostname.endsWith('.archive.org'));

/**
 * Where a fetch of a known image may be redirected to, or undefined when it may not be. Only the
 * Cover Art Archive redirects, and only to the Internet Archive. Host names only: an address such as
 * `127.0.0.1` or `[::1]` never ends in `.archive.org`.
 */
export const redirectsOf = (url: URL): ((to: URL) => boolean) | undefined =>
  url.protocol === 'https:' && url.hostname === 'coverartarchive.org'
    ? isInternetArchive
    : undefined;

/**
 * A TMDB image under the configured address, such as `w500/abc.jpg` under
 * `https://image.tmdb.org/t/p/`. The scheme and port are the configured ones.
 */
const isTmdbImage = (url: URL, imageUrl = defaultImageUrl): boolean => {
  const base = new URL(imageUrl.replace(/\/*$/, '/'));
  if (url.protocol !== base.protocol || url.host !== base.host) return false;
  if (!url.pathname.startsWith(base.pathname)) return false;
  return /^w\d{2,4}\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(url.pathname.slice(base.pathname.length));
};

const EntrySchema = z.object({ url: z.string(), savedAt: z.number() });

/** Undefined unless it is the address of a known provider's image, with nothing extra. */
const knownImageUrl = (config: ImageSources['config'], address: string): URL | undefined => {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  if (url.username || url.password || url.search || url.hash) return undefined;
  if (isTmdbImage(url, config.tmdbImageUrl)) return url;
  if (url.protocol !== 'https:' || url.port) return undefined;
  const known = knownImages.some(
    ({ host, path }) => url.hostname === host && path.test(url.pathname),
  );
  return known ? url : undefined;
};

const idOf = (url: URL) => createHash('sha256').update(url.href).digest('base64url').slice(0, 32);

/**
 * The /api/images path that serves a provider's image, such as a title's `posterUrl`. Undefined
 * when the address is not of an image the server may fetch. Only addresses handed out here can be
 * fetched through /api/images, so call it for each one a response gives a client.
 */
export const imagePath = (
  { database, config }: ImageSources,
  address: string | undefined,
): string | undefined => {
  const url = address === undefined ? undefined : knownImageUrl(config, address);
  if (!url) return undefined;
  const id = idOf(url);
  const stored = EntrySchema.safeParse(database.cache.get(namespace, id));
  // Saved at most once a day, so a long list of titles doesn't write a row for each. An IGDB
  // address lives a day, so it is saved again each hour it is handed out.
  const igdb = isIgdbImage(url);
  const saveEvery = igdb ? day / 24 : day;
  if (!stored.success || stored.data.savedAt < Date.now() - saveEvery * 1000) {
    database.cache.set(
      namespace,
      id,
      { url: url.href, savedAt: Date.now() },
      igdb ? igdbLifetimeSeconds : lifetimeSeconds,
    );
  }
  return `/api/images/${id}`;
};

/** Where to fetch an image the server handed out. Undefined for any other id. */
export const imageUrlOf = (
  { database, config }: ImageSources,
  imageId: string,
): URL | undefined => {
  const stored = EntrySchema.safeParse(database.cache.get(namespace, imageId));
  return stored.success ? knownImageUrl(config, stored.data.url) : undefined;
};
