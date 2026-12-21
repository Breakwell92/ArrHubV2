// Downloads a file and checks its SHA-256 before anything uses it. Streamed, so a large tarball
// never sits in memory. Ported from v1's downloadFile in electron/main/services/github.ts, with the
// checksum check added.
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { Fetch } from './server.js';

export type Download = (
  url: string,
  destination: string,
  sha256: string,
  onProgress?: (percent: number) => void,
) => Promise<void>;

export const createDownload =
  (fetch: Fetch): Download =>
  async (url, destination, sha256, onProgress) => {
    const response = await fetch(url, {
      headers: { 'user-agent': 'arrhub-desktop' },
      redirect: 'follow',
    });
    if (!response.ok || !response.body) {
      throw new Error(`The download answered ${String(response.status)}.`);
    }
    const total = Number(response.headers.get('content-length')) || 0;
    const hash = createHash('sha256');
    let received = 0;
    let lastPercent = -1;
    // Counted inside the pipeline, so the stream has one reader.
    const count = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        received += chunk.length;
        const percent = total > 0 ? Math.floor((received / total) * 100) : -1;
        if (percent !== lastPercent && percent >= 0) {
          lastPercent = percent;
          onProgress?.(percent);
        }
        done(null, chunk);
      },
    });
    const partial = `${destination}.part`;
    await mkdir(dirname(destination), { recursive: true });
    try {
      await pipeline(
        Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
        count,
        createWriteStream(partial),
      );
      const actual = hash.digest('hex');
      if (actual !== sha256.toLowerCase()) {
        throw new Error(
          `The download's SHA-256 is ${actual}, not the published ${sha256}. It was deleted.`,
        );
      }
      await rename(partial, destination);
    } finally {
      await rm(partial, { force: true });
    }
  };
