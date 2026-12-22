import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { archiveNames, createArchive } from './archive.js';
import type { ArchiveEntry } from './archive.js';

const entry = (name: string, text: string): ArchiveEntry => ({
  name,
  size: Buffer.byteLength(text),
  modified: new Date('2026-12-22T12:00:00Z'),
  open: () => Promise.resolve(Readable.from([Buffer.from(text)])),
});

/** Reads a ZIP of stored files by its central directory, as an unzip program does. */
const unzip = (zip: Buffer) => {
  const end = zip.lastIndexOf(Buffer.from('PK\u0005\u0006'));
  const files: Record<string, string> = {};
  let at = zip.readUInt32LE(end + 16);
  for (let count = zip.readUInt16LE(end + 10); count > 0; count -= 1) {
    const [crc, size] = [zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 24)];
    const [nameLength, extraLength] = [zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30)];
    const local = zip.readUInt32LE(at + 42);
    const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const content = zip.subarray(data, data + size);
    expect(crc32(content)).toBe(crc);
    files[zip.toString('utf8', at + 46, at + 46 + nameLength)] = content.toString();
    at += 46 + nameLength + extraLength + zip.readUInt16LE(at + 32);
  }
  return files;
};

describe('createArchive', () => {
  it('holds every file, and is as long as it said', async () => {
    const { size, body } = createArchive([
      entry('Album/01 - Één.flac', 'first'),
      entry('Album/02 - Two.flac', 'the second'),
    ]);
    const zip = await buffer(body);
    expect(zip).toHaveLength(size);
    expect(unzip(zip)).toEqual({
      'Album/01 - Één.flac': 'first',
      'Album/02 - Two.flac': 'the second',
    });
  });

  it('fails rather than end early when a file is gone or has changed', async () => {
    const gone = createArchive([
      { ...entry('a', 'a'), open: () => Promise.reject(new Error('gone')) },
    ]);
    await expect(buffer(gone.body)).rejects.toThrow('gone');
    const changed = createArchive([{ ...entry('a', 'abc'), size: 5 }]);
    await expect(buffer(changed.body)).rejects.toThrow();
  });

  it('closes the file it is reading when the download is cancelled', async () => {
    const endless = new Readable({
      read() {
        this.push(Buffer.alloc(65_536));
      },
    });
    const { body } = createArchive([
      { ...entry('a', ''), size: 1e9, open: () => Promise.resolve(endless) },
    ]);
    for await (const chunk of body) {
      expect(chunk).toBeDefined();
      if (endless.readableDidRead) break;
    }
    await expect.poll(() => endless.destroyed).toBe(true);
  });
});

describe('archiveNames', () => {
  it('keeps the folders below the shared one', () => {
    expect(
      archiveNames('Album', [
        '/m/X/Album/CD1/01.flac',
        '/m/X/Album/CD2/01.flac',
        '/m/X/Album/b.mp3',
      ]),
    ).toEqual(['Album/CD1/01.flac', 'Album/CD2/01.flac', 'Album/b.mp3']);
    expect(archiveNames('AC/DC: Live', ['C:\\m\\01.flac'])).toEqual(['AC DC Live/01.flac']);
  });

  it('tells names apart that clean to the same', () => {
    expect(archiveNames('A', ['/m/a?b.mp3', '/m/a*b.mp3'])).toEqual(['A/a b.mp3', 'A/a b (2).mp3']);
  });
});
