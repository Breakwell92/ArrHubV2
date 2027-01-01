import { link, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CleanupError, deleteLibraryFile, removeSupersededFile } from './remove.js';

let temp: string;
let media: string;
let old: string;

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof CleanupError ? error.kind : error),
  );

beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'arrhub-remove-'));
  media = join(temp, 'media');
  old = join(media, 'Films', 'Heat (1995)', 'Heat (1995) 720p.mkv');
  await mkdir(join(media, 'Films', 'Heat (1995)'), { recursive: true });
  await writeFile(old, 'old copy');
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

const known = (path: string) => path === old;

describe('removeSupersededFile', () => {
  it('deletes nothing without a confirmation when there is no recycle folder', async () => {
    const options = { isSuperseded: known, mediaRoots: [media] };
    expect(await refusal(removeSupersededFile(old, options))).toBe('needs_confirmation');
    expect(await refusal(removeSupersededFile(old, { ...options, deletePermanently: false }))).toBe(
      'needs_confirmation',
    );
    expect(await exists(old)).toBe(true);

    const removed = await removeSupersededFile(old, { ...options, deletePermanently: true });
    expect(removed).toEqual({ path: old, outcome: 'deleted', freedBytes: 8 });
    expect(await exists(old)).toBe(false);
  });

  it('moves the file to the recycle folder, keeping its path below the media root', async () => {
    const bin = join(temp, 'recycle');
    const options = { isSuperseded: known, mediaRoots: [media], recycleFolder: bin };
    const removed = await removeSupersededFile(old, options);
    const to = join(bin, 'Films', 'Heat (1995)', 'Heat (1995) 720p.mkv');
    expect(removed).toEqual({ path: old, outcome: 'recycled', recycledTo: to, freedBytes: 8 });
    expect(await exists(old)).toBe(false);
    expect(await readFile(to, 'utf8')).toBe('old copy');

    // A second file of the same name doesn't replace the first.
    await writeFile(old, 'older copy');
    const again = await removeSupersededFile(old, options);
    expect(again.recycledTo).toBe(`${to}.1`);
    expect(await readFile(to, 'utf8')).toBe('old copy');
  });

  it('refuses a file the database does not know as superseded', async () => {
    const options = { isSuperseded: () => false, mediaRoots: [media], deletePermanently: true };
    expect(await refusal(removeSupersededFile(old, options))).toBe('not_found');
    expect(await exists(old)).toBe(true);
  });

  it('never touches anything outside the media roots', async () => {
    const outside = join(temp, 'elsewhere.mkv');
    await writeFile(outside, 'not ours');
    const options = { isSuperseded: () => true, mediaRoots: [media], deletePermanently: true };
    expect(await refusal(removeSupersededFile(outside, options))).toBe('not_allowed');
    // Not even by climbing out of one.
    const climbing = join(media, '..', 'elsewhere.mkv');
    expect(await refusal(removeSupersededFile(climbing, options))).toBe('not_allowed');
    expect(await refusal(removeSupersededFile(media, options))).toBe('not_allowed');
    expect(await exists(outside)).toBe(true);
  });

  it('removes only plain files, and only whole paths', async () => {
    const folder = join(media, 'Films', 'Heat (1995)');
    const options = { isSuperseded: () => true, mediaRoots: [media], deletePermanently: true };
    expect(await refusal(removeSupersededFile(folder, options))).toBe('not_allowed');
    expect(await refusal(removeSupersededFile('Heat.mkv', options))).toBe('not_allowed');
    expect(await refusal(removeSupersededFile(join(media, 'gone.mkv'), options))).toBe('not_found');
    expect(await exists(folder)).toBe(true);
  });
});

describe('deleteLibraryFile', () => {
  it('deletes the file and the folder it leaves empty, but not the folders above', async () => {
    expect(await deleteLibraryFile(old, { mediaRoots: [media] })).toBe(8);
    expect(await exists(join(media, 'Films', 'Heat (1995)'))).toBe(false);
    expect(await exists(join(media, 'Films'))).toBe(true);
  });

  it('keeps a folder that holds something else, a media root and a root folder', async () => {
    const other = join(media, 'Films', 'Heat (1995)', 'Heat.srt');
    await writeFile(other, 'x');
    await deleteLibraryFile(old, { mediaRoots: [media] });
    expect(await exists(other)).toBe(true);

    const loose = join(media, 'Loose', 'a.mkv');
    await mkdir(join(media, 'Loose'));
    await writeFile(loose, 'x');
    await deleteLibraryFile(loose, { mediaRoots: [media], keepFolders: [join(media, 'Loose')] });
    expect(await exists(join(media, 'Loose'))).toBe(true);

    const root = join(temp, 'root');
    await mkdir(root);
    await writeFile(join(root, 'a.mkv'), 'x');
    await deleteLibraryFile(join(root, 'a.mkv'), { mediaRoots: [root] });
    expect(await exists(root)).toBe(true);
  });

  it('frees nothing while another name shares the data', async () => {
    await link(old, join(temp, 'seeding.mkv'));
    expect(await deleteLibraryFile(old, { mediaRoots: [media] })).toBe(0);
    expect(await exists(join(temp, 'seeding.mkv'))).toBe(true);
  });

  it('refuses a file outside the media roots, a folder and a missing file', async () => {
    const outside = join(temp, 'outside.mkv');
    await writeFile(outside, 'x');
    const options = { mediaRoots: [media] };
    expect(await refusal(deleteLibraryFile(outside, options))).toBe('not_allowed');
    expect(await refusal(deleteLibraryFile(join(media, 'Films'), options))).toBe('not_allowed');
    expect(await refusal(deleteLibraryFile(`${old}.gone`, options))).toBe('not_found');
    expect(await exists(outside)).toBe(true);
  });
});
