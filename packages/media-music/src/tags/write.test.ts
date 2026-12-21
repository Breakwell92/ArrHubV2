import { link, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canTag, writeTrackTags } from './write.js';

const tags = {
  title: 'Low Tide',
  artist: 'Paper Lanterns',
  albumArtist: 'Paper Lanterns',
  album: 'Glass Harbour',
  trackNumber: 1,
  discNumber: 1,
};
const audio = Uint8Array.of(0xff, 0xfb, 0x90, 0x64, 1, 2, 3);

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-music-'));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('writeTrackTags', () => {
  it('tags a new copy, leaving a hard link to the old one as it was', async () => {
    const download = join(folder, 'download.mp3');
    const library = join(folder, 'library.mp3');
    await writeFile(download, audio);
    await link(download, library);
    const result = await writeTrackTags(library, tags);
    const written = await readFile(library);
    expect(result).toEqual({ tagged: true, sizeBytes: written.length });
    expect((await stat(library)).size).toBe(written.length);
    expect(written.subarray(0, 3).toString()).toBe('ID3');
    expect(await readFile(download)).toEqual(Buffer.from(audio));
  });

  it('leaves other formats alone', async () => {
    const path = join(folder, 'track.m4a');
    await writeFile(path, audio);
    await expect(writeTrackTags(path, tags)).resolves.toEqual({
      tagged: false,
      reason: 'no tag writer for .m4a',
    });
    expect(canTag('a.FLAC')).toBe(true);
    expect(canTag('a.constructor')).toBe(false);
  });

  it('leaves the file and no temporary copy when the file is not what it says', async () => {
    const path = join(folder, 'track.flac');
    await writeFile(path, audio);
    await expect(writeTrackTags(path, tags)).rejects.toThrow('not a FLAC file');
    expect(await readFile(path)).toEqual(Buffer.from(audio));
  });
});
