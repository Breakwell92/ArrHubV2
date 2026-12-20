import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, createScrubber, openLog } from './log.js';

const secret = 'S3cret/with "quotes"';

const logged = (work: (log: ReturnType<typeof createLogger>) => void) => {
  const lines: string[] = [];
  work(createLogger({ write: (line) => lines.push(line) }, 'trace', [secret]));
  // Still JSON, whatever was taken out of it.
  return { text: lines.join(''), entries: lines.map((line) => JSON.parse(line) as object) };
};

describe('what never reaches the log', () => {
  it.each([
    ['a configured secret', { note: `x ${secret} y` }],
    ['a configured secret in a URL', `?a=${encodeURIComponent(secret)}`],
    ['an Authorization header', { headers: { authorization: `Bearer ${secret}` } }],
    ['a header in a message', 'sent Authorization: Bearer S3cretS3cret'],
    ['a key field', { deep: { apiKey: 'S3cret \\ "x" S3cret' } }],
    ['a token field', { accessToken: 'S3cret' }],
    ['the signature of a link', 'GET /api/files/1/stream?x=1&signature=S3cret'],
    ['the key of an indexer', 'GET https://tracker.example/api?t=search&apikey=S3cret failed'],
    ['a passkey in a path', 'https://tracker.example/S3cret/announce'],
    ['a password in a URL', 'http://admin:S3cret@qbittorrent.example:8080/api'],
    ['a magnet link', 'magnet:?xt=urn:btih:abc&tr=udp%3A%2F%2Ftracker%2FS3cret'],
  ])('%s', (_, value) => {
    const { text } = logged((log) => {
      if (typeof value === 'string') {
        log.info(value);
        log.error({ err: new Error(value) }, 'failed');
      } else log.info(value, 'message');
    });
    expect(text).not.toContain('S3cret');
    expect(text).toContain('[redacted]');
  });

  it('the request a library attached to its error', () => {
    const error = Object.assign(new Error('refused'), {
      code: 'ECONNREFUSED',
      config: { custom: 'S3cret' },
      rawPacket: Buffer.from('S3cret'),
    });
    const { entries } = logged((log) => {
      log.error({ err: error }, 'failed');
    });
    expect(Object.keys((entries[0] as { err: object }).err)).toEqual([
      'type',
      'message',
      'stack',
      'code',
    ]);
  });
});

describe('what the log keeps', () => {
  it.each([
    'Server listening at http://127.0.0.1:4848',
    'Basic search found 3 releases in "The Matrix"',
    'at run (file:///app/dist/jobs/jobs.js:10:5)',
    'GET /api/library?page=2&sort=title',
  ])('%s', (message) => {
    expect(createScrubber([secret])(message)).toBe(message);
  });

  it('the host of a URL', () => {
    expect(createScrubber([])('get https://tracker.example:9696/api?t=1 failed')).toBe(
      'get https://tracker.example:9696/[redacted] failed',
    );
  });
});

describe('openLog', () => {
  it('writes to a file that rolls over, and removes the oldest', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const folder = mkdtempSync(join(tmpdir(), 'arrhub-log-'));
    const files = () => readdirSync(folder).sort();
    const { log, close } = await openLog(folder, 'info', [secret]);
    try {
      log.info({ note: secret }, 'first');
      await vi.waitFor(() => {
        expect(readFileSync(join(folder, 'arrhub.1.log'), 'utf8')).toContain('"msg":"first"');
      });
      const filler = 'x'.repeat(11 * 1024 * 1024);
      for (let number = 2; number <= 8; number += 1) {
        log.info(filler);
        await vi.waitFor(
          () => {
            expect(files()).toContain(`arrhub.${String(number)}.log`);
          },
          { timeout: 5_000 },
        );
      }
      await vi.waitFor(() => {
        expect(files()).not.toContain('arrhub.2.log');
        expect(files()).toContain('arrhub.4.log');
      });
      log.info('last');
    } finally {
      await close();
      stdout.mockRestore();
    }
    expect(readFileSync(join(folder, 'arrhub.8.log'), 'utf8')).toContain('"msg":"last"');
    rmSync(folder, { recursive: true });
  }, 30_000);
});
