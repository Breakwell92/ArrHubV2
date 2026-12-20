import { createHash } from 'node:crypto';
import type { Database } from '@arrhub/db';
import { z } from 'zod';

const namespace = 'images';
const day = 24 * 60 * 60;
// TMDB's terms allow 6 months at most. An address handed out again lives on.
const lifetimeSeconds = 180 * day;

/** The only images the server fetches, by host and path. Add a provider's image host here. */
const knownImages: readonly { host: string; path: RegExp }[] = [
  { host: 'image.tmdb.org', path: /^\/t\/p\/w\d{2,4}\/[\w-]+\.(?:jpe?g|png|webp)$/i },
  {
    host: 's4.anilist.co',
    path: /^\/file\/anilistcdn\/media\/anime\/(?:cover\/(?:extraLarge|large|medium|small)|banner)\/[\w-]+\.(?:jpe?g|png|webp)$/i,
  },
];

const EntrySchema = z.object({ url: z.string(), savedAt: z.number() });

/** Undefined unless it is an https address of a known provider's image, with nothing extra. */
const knownImageUrl = (address: string): URL | undefined => {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  const plain = url.protocol === 'https:' && !url.port && !url.username && !url.password;
  if (!plain || url.search || url.hash) return undefined;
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
export const imagePath = (database: Database, address: string | undefined): string | undefined => {
  const url = address === undefined ? undefined : knownImageUrl(address);
  if (!url) return undefined;
  const id = idOf(url);
  const stored = EntrySchema.safeParse(database.cache.get(namespace, id));
  // Saved at most once a day, so a long list of titles doesn't write a row for each.
  if (!stored.success || stored.data.savedAt < Date.now() - day * 1000) {
    database.cache.set(namespace, id, { url: url.href, savedAt: Date.now() }, lifetimeSeconds);
  }
  return `/api/images/${id}`;
};

/** Where to fetch an image the server handed out. Undefined for any other id. */
export const imageUrlOf = (database: Database, imageId: string): URL | undefined => {
  const stored = EntrySchema.safeParse(database.cache.get(namespace, imageId));
  return stored.success ? knownImageUrl(stored.data.url) : undefined;
};
