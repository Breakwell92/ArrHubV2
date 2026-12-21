import { afterAll, describe, expect, it } from 'vitest';
import { announceReply, compactPeers, startTracker } from './tracker.js';

describe('the tracker', () => {
  it('writes peers in the compact form', () => {
    expect(compactPeers([{ ip: '172.31.98.3', port: 6881 }])).toEqual(
      Buffer.from([172, 31, 98, 3, 0x1a, 0xe1]),
    );
    expect(() => compactPeers([{ ip: 'seeder', port: 1 }])).toThrow(/IPv4/);
  });

  // The port range kept for this work's servers.
  const tracker = startTracker([{ ip: '10.0.0.2', port: 6881 }], { host: '127.0.0.1', port: 4561 });
  afterAll(async () => {
    await (await tracker).close();
  });

  it('answers an announce with the seeder, and nothing else', async () => {
    const { url, announces } = await tracker;
    const answer = await fetch(`${url}/announce?info_hash=%01%02&port=6881&left=0`);
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(
      announceReply([{ ip: '10.0.0.2', port: 6881 }]),
    );
    expect(announces()).toBe(1);
    expect((await fetch(`${url}/scrape`)).status).toBe(404);
  });
});
