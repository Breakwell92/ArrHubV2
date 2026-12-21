import { imageTypes } from './image-store.js';
import type { ImageType, StoredImage } from './image-store.js';

export const maxImageBytes = 10 * 1024 * 1024;
/** The most redirects followed for one image, where any are allowed. */
export const maxRedirects = 3;

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

/** Why an image could not be fetched. The message names no address. */
export class DownloadError extends Error {
  override readonly name = 'DownloadError';
}

const isImageType = (type: string): type is ImageType => type in imageTypes;

/** The first bytes each type starts with, so a page sent as an image is refused. */
const looksLike = (type: ImageType, bytes: Buffer): boolean => {
  if (type === 'image/jpeg') return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (type === 'image/png')
    return bytes.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'));
  return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
};

/**
 * Fetches one image, refusing anything that isn't one, or is too big. Redirects are refused, as
 * they could lead anywhere, unless `mayRedirectTo` allows where each one leads.
 */
export const downloadImage = async (
  url: URL,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  mayRedirectTo?: (to: URL) => boolean,
): Promise<StoredImage> => {
  let address = url;
  let response: Response;
  for (let hops = 0; ; hops += 1) {
    response = await fetcher(address, {
      signal,
      // Followed here, one at a time, so each address is checked first.
      redirect: mayRedirectTo ? 'manual' : 'error',
      headers: { accept: 'image/*' },
    });
    if (!mayRedirectTo || !redirectStatuses.has(response.status)) break;
    await response.body?.cancel();
    if (hops >= maxRedirects) throw new DownloadError('the image host redirected too many times');
    const location = response.headers.get('location');
    const next =
      location && URL.canParse(location, address.href) ? new URL(location, address) : null;
    if (!next || !mayRedirectTo(next)) {
      throw new DownloadError('the image host redirected somewhere the server may not fetch');
    }
    address = next;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new DownloadError(`the image host answered with HTTP ${String(response.status)}`);
  }
  const type =
    (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!isImageType(type)) {
    await response.body?.cancel();
    throw new DownloadError(`the image host sent ${type || 'no type'}, not an image`);
  }
  if (Number(response.headers.get('content-length')) > maxImageBytes) {
    await response.body?.cancel();
    throw new DownloadError('the image is too big');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Node's types leave the chunks untyped. A fetch body's are bytes.
  const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  for (let chunk = await reader?.read(); chunk && !chunk.done; chunk = await reader?.read()) {
    const { value } = chunk;
    size += value.length;
    // The length it gave may not be true.
    if (size > maxImageBytes) {
      await reader?.cancel();
      throw new DownloadError('the image is too big');
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  if (!looksLike(type, bytes)) {
    throw new DownloadError(`the image host sent something that is not ${type}`);
  }
  return { type, bytes };
};
