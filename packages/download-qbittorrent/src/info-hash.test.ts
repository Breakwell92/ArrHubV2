import { describe, expect, it } from 'vitest';
import { hashesOf } from './info-hash.js';
import { encode, makeHybridTorrent, makeTorrent } from './testing/torrents.js';

const v1 = '0123456789abcdef0123456789abcdef01234567';
const v2 = 'ab'.repeat(32);

const ofMagnet = (magnetUri: string) => hashesOf({ kind: 'magnet', magnetUri });
const ofFile = (content: Uint8Array) => hashesOf({ kind: 'file', content });

describe('hashes of a magnet link', () => {
  it('reads hex, base32 and v2 hashes', () => {
    expect(ofMagnet(`magnet:?dn=a&xt=urn:btih:${v1.toUpperCase()}`)).toEqual({ v1 });
    expect(ofMagnet('magnet:?xt=urn:btih:AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH')).toEqual({ v1 });
    expect(ofMagnet(`magnet:?xt=urn:btmh:1220${v2}`)).toEqual({ v2 });
    expect(ofMagnet(`magnet:?xt.1=urn:btih:${v1}&xt.2=urn:btmh:1220${v2}`)).toEqual({ v1, v2 });
  });

  it.each([
    'https://tracker.example/secret.torrent',
    `magnet:?xt=urn:btih:${v1}\nhttps://tracker.example/secret.torrent`,
    'magnet:?dn=secret',
    'magnet:?xt=urn:btih:secret',
  ])('refuses anything else, without repeating it: %j', (uri) => {
    expect(() => ofMagnet(uri)).toThrow(
      expect.objectContaining({
        kind: 'bad_response',
        message: expect.not.stringContaining('secret') as string,
      }),
    );
  });
});

describe('hashes of a torrent file', () => {
  it('reads v1 and hybrid torrents', () => {
    const plain = makeTorrent('plain');
    expect(ofFile(plain.content)).toEqual({ v1: plain.v1 });
    const hybrid = makeHybridTorrent('hybrid');
    expect(ofFile(hybrid.content)).toEqual({ v1: hybrid.v1, v2: hybrid.v2 });
  });

  it('reads a file that is part of a larger buffer', () => {
    const { content, v1: expected } = makeTorrent('part');
    const buffer = new Uint8Array(content.length + 8);
    buffer.set(content, 4);
    expect(ofFile(buffer.subarray(4, -4))).toEqual({ v1: expected });
  });

  it('refuses a broken file', () => {
    const { content } = makeTorrent('broken');
    const files = [
      new Uint8Array(),
      Buffer.from('<html>'),
      content.subarray(0, -3),
      Buffer.from('d4:info9999999999:'),
      Buffer.from('d4:infoi1'),
      Buffer.from('d4:infoi1ee'),
      Buffer.from(`d1:a${'l'.repeat(100_000)}`),
      encode({ announce: 'x' }),
    ];
    for (const file of files) {
      expect(() => ofFile(file)).toThrow(expect.objectContaining({ kind: 'bad_response' }));
    }
  });
});
