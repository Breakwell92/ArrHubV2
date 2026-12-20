import { createHash } from 'node:crypto';

type Bencoded = string | number | Buffer | Bencoded[] | { [key: string]: Bencoded };

export interface TestTorrent {
  content: Uint8Array;
  magnetUri: string;
  v1: string;
  v2?: string;
  files: { path: string; sizeBytes: number }[];
}

const PIECE_LENGTH = 16_384;

/** A v1 torrent with two small files, and no trackers. */
export function makeTorrent(name: string): TestTorrent {
  const files = [
    { file: 'video.mkv', data: Buffer.from(`${name} video`) },
    { file: 'notes.txt', data: Buffer.from(`${name} notes`) },
  ];
  const info = {
    files: files.map(({ file, data }) => ({ length: data.length, path: [file] })),
    name,
    'piece length': PIECE_LENGTH,
    pieces: sha1(Buffer.concat(files.map(({ data }) => data))),
  };
  return {
    content: encode({ info }),
    ...hashes(info),
    files: files.map(({ file, data }) => ({ path: `${name}/${file}`, sizeBytes: data.length })),
  };
}

/** A hybrid torrent with one small file. Its magnet link has only the v1 hash, as many do. */
export function makeHybridTorrent(name: string): TestTorrent & { v2: string } {
  const data = Buffer.from(`${name} data`);
  const info = {
    'file tree': { [name]: { '': { length: data.length, 'pieces root': sha256(data) } } },
    length: data.length,
    'meta version': 2,
    name,
    'piece length': PIECE_LENGTH,
    pieces: sha1(data),
  };
  return {
    content: encode({ info, 'piece layers': {} }),
    ...hashes(info),
    v2: sha256(encode(info)).toString('hex'),
    files: [{ path: name, sizeBytes: data.length }],
  };
}

function hashes(info: Bencoded): { v1: string; magnetUri: string } {
  const v1 = sha1(encode(info)).toString('hex');
  return { v1, magnetUri: `magnet:?xt=urn:btih:${v1}` };
}

export function encode(value: Bencoded): Buffer {
  if (typeof value === 'number') return Buffer.from(`i${String(value)}e`);
  if (typeof value === 'string') return encode(Buffer.from(value));
  if (Buffer.isBuffer(value))
    return Buffer.concat([Buffer.from(`${String(value.length)}:`), value]);
  if (Array.isArray(value)) return wrap('l', value.map(encode));
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return wrap(
    'd',
    entries.flatMap(([key, item]) => [encode(key), encode(item)]),
  );
}

function wrap(type: 'l' | 'd', parts: Buffer[]): Buffer {
  return Buffer.concat([Buffer.from(type), ...parts, Buffer.from('e')]);
}

function sha1(data: Buffer): Buffer {
  return createHash('sha1').update(data).digest();
}

function sha256(data: Buffer): Buffer {
  return createHash('sha256').update(data).digest();
}
