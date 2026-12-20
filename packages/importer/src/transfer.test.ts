import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { placeFile } from './transfer.js';

let folder: string;
let source: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-transfer-'));
  source = join(folder, 'film.mkv');
  await writeFile(source, 'video');
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

const inode = async (path: string) => (await stat(path, { bigint: true })).ino;

describe('placeFile', () => {
  it('hard links into new folders', async () => {
    const destination = join(folder, 'library', 'Film (2020)', 'Film (2020).mkv');
    expect(await placeFile(source, destination)).toBe('hardlink');
    expect(await inode(destination)).toBe(await inode(source));
  });

  it('copies when the link crosses disks', async () => {
    const destination = join(folder, 'library', 'film.mkv');
    const crossDisk = {
      link: () => Promise.reject(Object.assign(new Error('cross-device link'), { code: 'EXDEV' })),
    };
    expect(await placeFile(source, destination, crossDisk)).toBe('copy');
    expect(await readFile(destination, 'utf8')).toBe('video');
    expect(await inode(destination)).not.toBe(await inode(source));
    expect(await readFile(source, 'utf8')).toBe('video');
  });

  it('replaces another file, and leaves the same one alone', async () => {
    const destination = join(folder, 'library', 'film.mkv');
    await mkdir(join(folder, 'library'));
    await writeFile(destination, 'old');
    expect(await placeFile(source, destination)).toBe('hardlink');
    expect(await readFile(destination, 'utf8')).toBe('video');
    expect(await placeFile(source, destination)).toBe('existing');
  });

  it('fails on other errors without leaving anything behind', async () => {
    const destination = join(folder, 'library', 'film.mkv');
    const denied = {
      link: () => Promise.reject(Object.assign(new Error('no space'), { code: 'ENOSPC' })),
    };
    await expect(placeFile(source, destination, denied)).rejects.toThrow('no space');
    await expect(stat(destination)).rejects.toThrow();
  });
});
