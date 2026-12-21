import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeTorrent } from './torrent.js';

describe('makeTorrent', () => {
  const data = Buffer.alloc(40_000, 7);
  const torrent = makeTorrent('Test.Film.mkv', data, 'http://172.31.98.1:6969/announce');
  const text = torrent.file.toString('latin1');

  it('describes one file, its pieces and the tracker', () => {
    expect(text.startsWith('d8:announce32:http://172.31.98.1:6969/announce')).toBe(true);
    expect(text).toContain('6:lengthi40000e4:name13:Test.Film.mkv12:piece lengthi16384e');
    // 40 000 bytes are three pieces of 16 KiB, so 60 bytes of hashes.
    expect(text).toContain('6:pieces60:');
    expect(text).toContain('7:privatei1e');
  });

  it('hashes the info dictionary exactly as it is written', () => {
    const start = text.indexOf('4:infod') + '4:info'.length;
    const info = torrent.file.subarray(start, torrent.file.length - 1);
    expect(torrent.infoHash).toBe(createHash('sha1').update(info).digest('hex'));
    expect(torrent.infoHash).toMatch(/^[0-9a-f]{40}$/);
  });
});
