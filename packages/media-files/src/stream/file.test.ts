import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotServableError, openLibraryFile, respondWithFile, mediaType } from './file.js';

let folder: string;
let library: string;
let outside: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-files-'));
  library = join(folder, 'library');
  outside = join(folder, 'outside');
  await mkdir(join(library, 'Heat (1995)'), { recursive: true });
  await mkdir(outside);
  await writeFile(join(library, 'Heat (1995)', 'Heat.mp4'), '0123456789');
  await writeFile(join(outside, 'secret.mp4'), 'secret');
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => 'opened',
    (error: unknown) => (error instanceof NotServableError ? error.message : error),
  );

describe('openLibraryFile', () => {
  it('opens a file inside a root', async () => {
    const file = await openLibraryFile(join(library, 'Heat (1995)', 'Heat.mp4'), [library]);
    expect(file.size).toBe(10);
    await file.handle.close();
  });

  it('refuses a file outside the roots, or with no roots', async () => {
    const secret = join(outside, 'secret.mp4');
    expect(await refusal(openLibraryFile(secret, [library]))).toMatch(/not inside/);
    expect(
      await refusal(openLibraryFile(join(library, '..', 'outside', 'secret.mp4'), [library])),
    ).toMatch(/not inside/);
    expect(await refusal(openLibraryFile(join(library, 'Heat (1995)', 'Heat.mp4'), []))).toMatch(
      /not inside/,
    );
  });

  it('follows links before it checks', async () => {
    // A junction needs no special rights on Windows, and is a plain link elsewhere.
    await symlink(outside, join(library, 'escape'), 'junction');
    const through = join(library, 'escape', 'secret.mp4');
    expect(await refusal(openLibraryFile(through, [library]))).toMatch(/not inside/);
    // A root that is itself a link still holds its files.
    const linkedRoot = join(folder, 'linked');
    await symlink(library, linkedRoot, 'junction');
    const file = await openLibraryFile(join(library, 'Heat (1995)', 'Heat.mp4'), [linkedRoot]);
    await file.handle.close();
  });

  it('refuses a missing file and a folder', async () => {
    expect(await refusal(openLibraryFile(join(library, 'nope.mp4'), [library]))).toMatch(/missing/);
    expect(await refusal(openLibraryFile(join(library, 'Heat (1995)'), [library]))).toMatch(
      /not a file/,
    );
  });
});

describe('respondWithFile', () => {
  const respond = async (request: Parameters<typeof respondWithFile>[1]) => {
    const file = await openLibraryFile(join(library, 'Heat (1995)', 'Heat.mp4'), [library]);
    const response = await respondWithFile(file, request, 'video/mp4');
    return { ...response, text: response.body && (await text(response.body)) };
  };

  it('sends the whole file', async () => {
    const response = await respond({});
    expect(response.status).toBe(200);
    expect(response.text).toBe('0123456789');
    expect(response.headers).toMatchObject({
      'accept-ranges': 'bytes',
      'content-length': '10',
      'content-type': 'video/mp4',
    });
  });

  it('sends a range', async () => {
    const response = await respond({ range: 'bytes=2-4' });
    expect(response.status).toBe(206);
    expect(response.text).toBe('234');
    expect(response.headers).toMatchObject({
      'content-range': 'bytes 2-4/10',
      'content-length': '3',
    });
  });

  it('refuses a range past the end', async () => {
    const response = await respond({ range: 'bytes=10-' });
    expect(response.status).toBe(416);
    expect(response.body).toBeUndefined();
    expect(response.headers['content-range']).toBe('bytes */10');
  });

  it('resumes only a file that has not changed', async () => {
    const { headers } = await respond({});
    const etag = headers.etag ?? '';
    expect((await respond({ range: 'bytes=5-', ifRange: etag })).text).toBe('56789');
    expect((await respond({ range: 'bytes=5-', ifRange: headers['last-modified'] })).status).toBe(
      206,
    );
    const changed = await respond({ range: 'bytes=5-', ifRange: '"something-else"' });
    expect([changed.status, changed.text]).toEqual([200, '0123456789']);
  });

  it('sends only the headers for HEAD', async () => {
    const response = await respond({ headOnly: true, range: 'bytes=0-1' });
    expect([response.status, response.body, response.headers['content-length']]).toEqual([
      206,
      undefined,
      '2',
    ]);
  });
});

describe('mediaType', () => {
  it('names the common containers', () => {
    expect(mediaType('/a/b.MP4')).toBe('video/mp4');
    expect(mediaType('/a/b.mkv')).toBe('video/x-matroska');
    expect(mediaType('/a/01 - Song.FLAC')).toBe('audio/flac');
    expect(mediaType('/a/b.mp3')).toBe('audio/mpeg');
    expect(mediaType('/a/b.xyz')).toBe('application/octet-stream');
  });
});
