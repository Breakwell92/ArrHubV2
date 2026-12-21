import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashOfChunks, openSubtitlesHash } from './hash.js';

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-hash-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const hashOf = async (bytes: Uint8Array) => {
  const path = join(folder, 'video.mkv');
  await writeFile(path, bytes);
  return openSubtitlesHash(path);
};

// Expected values worked out by hand, and checked with a separate Python version of their
// reference code. Their docs' own examples, breakdance.avi (8e245d9679d31e12) and dummy.bin
// (61f7751fc2a72bfb), need their sample files, which are not in the repo.
describe('openSubtitlesHash', () => {
  it('is the size alone for a file of zeros', async () => {
    expect(await hashOf(new Uint8Array(131_072))).toBe('0000000000020000');
  });

  it('keeps the sum to 64 bits', async () => {
    // 16,384 words of 2^64 - 1 take 16,384 off the size: 131,072 - 16,384 = 0x1c000.
    expect(await hashOf(new Uint8Array(131_072).fill(0xff))).toBe('000000000001c000');
  });

  it('reads only the first and last 64 KiB of a bigger file', async () => {
    const bytes = Uint8Array.from({ length: 200_000 }, (_, index) => index % 256);
    expect(await hashOf(bytes)).toBe('a0601fdf9f620d40');
    // A change in the middle changes nothing.
    bytes[100_000] = 7;
    expect(await hashOf(bytes)).toBe('a0601fdf9f620d40');
    bytes[0] = 7;
    expect(await hashOf(bytes)).not.toBe('a0601fdf9f620d40');
  });

  it('reads a short file as both ends, padding the last word', async () => {
    expect(await hashOf(new TextEncoder().encode('0123456789'))).toBe('6e6c6a686664d4da');
  });

  it('is 16 hex digits with leading zeros', () => {
    expect(hashOfChunks(1, Buffer.alloc(0), Buffer.alloc(0))).toBe('0000000000000001');
  });
});
