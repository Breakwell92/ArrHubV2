import { createHash } from 'node:crypto';
import { PluginError, type TorrentSource } from '@arrhub/contracts';

/** In lower case hex. A hybrid torrent has both. */
export interface SourceHashes {
  v1?: string;
  v2?: string;
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

export function hashesOf(source: TorrentSource): SourceHashes {
  const hashes = source.kind === 'magnet' ? ofMagnet(source.magnetUri) : ofFile(source.content);
  if (!hashes.v1 && !hashes.v2) {
    throw new PluginError('bad_response', `the ${source.kind} has no info hash`);
  }
  return hashes;
}

function ofMagnet(uri: string): SourceHashes {
  // qBittorrent would fetch any other link itself, and takes each line as a link of its own.
  if (!/^magnet:\?\S+$/i.test(uri)) {
    throw new PluginError('bad_response', 'the magnet link is not valid');
  }
  const hashes: SourceHashes = {};
  for (const [name, value] of new URLSearchParams(uri.slice('magnet:?'.length))) {
    if (!/^xt(?:\.\d+)?$/i.test(name)) continue;
    const topic = value.toLowerCase();
    const v1 = /^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})$/.exec(topic)?.[1];
    if (v1) hashes.v1 ??= v1.length === 40 ? v1 : base32ToHex(v1);
    const v2 = /^urn:btmh:1220([0-9a-f]{64})$/.exec(topic)?.[1];
    if (v2) hashes.v2 ??= v2;
  }
  return hashes;
}

function base32ToHex(text: string): string {
  const bits = Array.from(text, (char) => BASE32.indexOf(char).toString(2).padStart(5, '0')).join(
    '',
  );
  return (bits.match(/.{4}/g) ?? []).map((four) => parseInt(four, 2).toString(16)).join('');
}

/** The hash covers the bytes of `info` as they are in the file, so find where it starts and ends. */
function ofFile(content: Uint8Array): SourceHashes {
  const file = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  const info = readDictionary(file, 0).get('info');
  if (!info) return {};
  const fields = readDictionary(file, info.start);
  const version = fields.get('meta version');
  const isV2 = version && file.toString('latin1', version.start, version.end) === 'i2e';
  const digest = (algorithm: string) =>
    createHash(algorithm).update(file.subarray(info.start, info.end)).digest('hex');
  return {
    ...(fields.has('pieces') && { v1: digest('sha1') }),
    ...(isV2 && { v2: digest('sha256') }),
  };
}

interface Span {
  start: number;
  end: number;
}

const [DICTIONARY, LIST, INTEGER, END] = [0x64, 0x6c, 0x69, 0x65];

/** Where each value is. */
function readDictionary(file: Buffer, start: number): Map<string, Span> {
  if (file[start] !== DICTIONARY) throw invalidFile();
  const entries = new Map<string, Span>();
  let at = start + 1;
  while (file[at] !== END) {
    const key = readString(file, at);
    at = skipValue(file, key.end);
    entries.set(file.toString('latin1', key.start, key.end), { start: key.end, end: at });
  }
  return entries;
}

/** Returns where the value ends. It counts how deep it is, as recursion could overflow. */
function skipValue(file: Buffer, start: number): number {
  let at = start;
  let depth = 0;
  do {
    const type = file[at];
    if (type === DICTIONARY || type === LIST) {
      depth++;
      at++;
    } else if (type === END && depth > 0) {
      depth--;
      at++;
    } else if (type === INTEGER) {
      const end = file.indexOf(END, at);
      if (end < 0) throw invalidFile();
      at = end + 1;
    } else {
      at = readString(file, at).end;
    }
  } while (depth > 0);
  return at;
}

function readString(file: Buffer, at: number): Span {
  const length = /^(\d{1,10}):/.exec(file.toString('latin1', at, at + 11))?.[1];
  if (length === undefined) throw invalidFile();
  const start = at + length.length + 1;
  const end = start + Number(length);
  if (end > file.length) throw invalidFile();
  return { start, end };
}

function invalidFile(): PluginError {
  return new PluginError('bad_response', 'the torrent file is not valid');
}
