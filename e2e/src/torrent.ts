import { createHash } from 'node:crypto';
import { bencode } from './bencode.js';

export interface Torrent {
  /** The .torrent file. */
  file: Buffer;
  /** The v1 info hash, in lower case hex. */
  infoHash: string;
}

const pieceLength = 16_384;

const sha1 = (data: Uint8Array) => createHash('sha1').update(data).digest();

/**
 * A v1 torrent of one file, announced to one tracker. It is private, so clients find peers only
 * through that tracker: never DHT, peer exchange or local discovery.
 */
export function makeTorrent(name: string, data: Uint8Array, announce: string): Torrent {
  const pieces: Buffer[] = [];
  for (let start = 0; start < data.length; start += pieceLength) {
    pieces.push(sha1(data.subarray(start, start + pieceLength)));
  }
  const info = {
    length: data.length,
    name,
    'piece length': pieceLength,
    pieces: Buffer.concat(pieces),
    private: 1,
  };
  return {
    file: bencode({ announce, 'created by': 'ArrHub e2e', info }),
    infoHash: sha1(bencode(info)).toString('hex'),
  };
}
