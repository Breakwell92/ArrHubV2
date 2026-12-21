import { open } from 'node:fs/promises';

/** How much of each end of the file the hash reads. */
export const hashChunkBytes = 64 * 1024;

const mask = (1n << 64n) - 1n;

/** Adds a chunk as 64-bit little-endian words. A short last word is padded with zeros. */
const addWords = (sum: bigint, chunk: Buffer): bigint => {
  let total = sum;
  const whole = chunk.length - (chunk.length % 8);
  for (let offset = 0; offset < whole; offset += 8) {
    total = (total + chunk.readBigUInt64LE(offset)) & mask;
  }
  if (whole < chunk.length) {
    const padded = Buffer.alloc(8);
    chunk.copy(padded, 0, whole);
    total = (total + padded.readBigUInt64LE(0)) & mask;
  }
  return total;
};

/** The OpenSubtitles hash of bytes already read: the size plus the words of both ends. */
export const hashOfChunks = (sizeBytes: number, head: Buffer, tail: Buffer): string =>
  addWords(addWords(BigInt(sizeBytes) & mask, head), tail)
    .toString(16)
    .padStart(16, '0');

/**
 * The OpenSubtitles "moviehash" of a file: its size plus the 64-bit little-endian words of its
 * first and last 64 KiB, kept to 64 bits, as 16 hex digits. A file shorter than 64 KiB has both
 * ends the whole file, as in their reference code.
 */
export const openSubtitlesHash = async (path: string): Promise<string> => {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, hashChunkBytes);
    const read = async (position: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      return buffer.subarray(0, bytesRead);
    };
    const head = await read(0);
    const tail = await read(Math.max(0, size - hashChunkBytes));
    return hashOfChunks(size, head, tail);
  } finally {
    await handle.close();
  }
};
