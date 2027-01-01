import { describe, expect, it } from 'vitest';
import { publicTrackers, shareableMagnet } from './magnet.js';

const hash = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a';
const v2 = 'a'.repeat(64);
const name = 'Heat & Dust 1995 1080p';
const read = (magnet: string | undefined) => {
  const params = new URLSearchParams(magnet?.slice('magnet:?'.length));
  return { topics: params.getAll('xt'), name: params.get('dn'), trackers: params.getAll('tr') };
};
const withTrackers = (...trackers: string[]) =>
  `magnet:?xt=urn:btih:${hash}${trackers.map((one) => `&tr=${encodeURIComponent(one)}`).join('')}`;

describe('shareableMagnet', () => {
  it('builds a link from a hash, with public trackers', () => {
    const magnet = shareableMagnet({ name, infoHash: hash });
    expect(magnet).toMatch(`magnet:?xt=urn:btih:${hash}&dn=Heat%20%26%20Dust%201995%201080p&tr=`);
    expect(read(magnet)).toEqual({
      topics: [`urn:btih:${hash}`],
      name,
      trackers: publicTrackers,
    });
  });

  it("keeps the original link's hashes and public trackers, and nothing else", () => {
    const tracker = 'udp://tracker.example.org:1337/announce';
    const original = `${withTrackers(tracker, tracker)}&xt=urn:btmh:1220${v2}&dn=Other&as=https://x.example/?key=abc`;
    const magnet = shareableMagnet({ name, magnetUri: original, infoHash: 'b'.repeat(40) });
    expect(read(magnet)).toEqual({
      topics: [`urn:btih:${hash}`, `urn:btmh:1220${v2}`],
      name,
      trackers: [tracker],
    });
    expect(magnet).not.toContain('key=abc');
  });

  it.each([
    'https://tracker.example.org/0123456789abcdef0123456789abcdef/announce',
    'https://tracker.example.org/a1b2c3d4e5f6/announce',
    'https://tracker.example.org/announce?passkey=abcdef123456',
    'https://tracker.example.org/announce?u=me',
    'https://me:secret@tracker.example.org/announce',
  ])('leaves out a tracker that could hold a personal key: %s', (tracker) => {
    expect(read(shareableMagnet({ name, magnetUri: withTrackers(tracker) })).trackers).toEqual(
      publicTrackers,
    );
  });

  it('names a version 2 hash as one, and keeps a base32 one', () => {
    expect(read(shareableMagnet({ name, infoHash: v2 })).topics).toEqual([`urn:btmh:1220${v2}`]);
    const base32 = `urn:btih:${'A2'.repeat(16)}`;
    expect(read(shareableMagnet({ name, magnetUri: `magnet:?xt=${base32}` })).topics).toEqual([
      base32,
    ]);
  });

  it('gives nothing without a hash', () => {
    expect(shareableMagnet({ name })).toBeUndefined();
    expect(shareableMagnet({ name, magnetUri: 'magnet:?dn=Heat' })).toBeUndefined();
  });
});
