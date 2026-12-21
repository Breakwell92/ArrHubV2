import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDownload } from './download.js';
import { fakeFetch } from './testing/fakes.js';

const url = 'https://example.invalid/arrhub.tar.gz';
const bytes = new Uint8Array(200_000).map((_, index) => index % 251);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const answer = () => new Response(bytes, { headers: { 'content-length': String(bytes.length) } });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arrhub-desktop-download-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('createDownload', () => {
  it('saves the file when its SHA-256 matches, and reports progress', async () => {
    const download = createDownload(fakeFetch({ [url]: answer }).fetch);
    const destination = join(dir, 'nested', 'arrhub.tar.gz');
    const progress: number[] = [];
    await download(url, destination, sha256.toUpperCase(), (percent) => progress.push(percent));
    expect(readFileSync(destination)).toEqual(Buffer.from(bytes));
    expect(progress.at(-1)).toBe(100);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(existsSync(`${destination}.part`)).toBe(false);
  });

  it('deletes the file when its SHA-256 differs', async () => {
    const download = createDownload(fakeFetch({ [url]: answer }).fetch);
    const destination = join(dir, 'arrhub.tar.gz');
    await expect(download(url, destination, 'f'.repeat(64))).rejects.toThrow(/not the published/);
    expect(existsSync(destination)).toBe(false);
    expect(existsSync(`${destination}.part`)).toBe(false);
  });

  it('fails on an error answer', async () => {
    const download = createDownload(
      fakeFetch({ [url]: new Response('gone', { status: 404 }) }).fetch,
    );
    await expect(download(url, join(dir, 'x'), sha256)).rejects.toThrow(/answered 404/);
  });
});
