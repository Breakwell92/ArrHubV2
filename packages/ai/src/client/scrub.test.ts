import { describe, expect, it } from 'vitest';
import { scrubText } from './scrub.js';

const passkey = '0123456789abcdef0123456789abcdef';

describe('scrubText', () => {
  it.each([
    ['a passkey in a tracker path', `http://tracker.example.org:2710/${passkey}/announce`],
    ['a passkey parameter', `https://tracker.example.org/announce.php?passkey=hunter2secret`],
    ['an apikey parameter', 'https://indexer.example/api?t=search&apikey=hunter2secret&q=x'],
    ['an api_key outside a link', 'use api_key=hunter2secret here'],
    ['a torrent_pass', 'download.php?id=1&torrent_pass=hunter2secret'],
    ['a bare hex passkey', `the passkey is ${passkey}`],
    ['an OpenAI style key', 'sk-proj-hunter2secretAAAAAAAAAAAA'],
    ['an Anthropic style key', 'sk-ant-api03-hunter2secretAAAAAAAAAAAA'],
  ])('removes %s', (_name, text) => {
    const scrubbed = scrubText(text);
    expect(scrubbed).not.toContain('hunter2secret');
    expect(scrubbed).not.toContain(passkey);
  });

  it('removes a magnet link with its trackers', () => {
    const magnet = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Film&tr=http%3A%2F%2Ft.example%2F${passkey}%2Fannounce`;
    const scrubbed = scrubText(`grab ${magnet} now`);
    expect(scrubbed).toBe('grab [magnet link] now');
  });

  it('keeps a link host, which says what it was', () => {
    expect(scrubText('see https://user:pw@tracker.example.org/t/1?key=abc')).toBe(
      'see https://tracker.example.org/[redacted]',
    );
  });

  it('removes any secret it is given, wherever it is', () => {
    expect(scrubText('my key is Zq9-short', ['Zq9-short'])).toBe('my key is [redacted]');
  });

  it.each([
    ['D:\\Media\\Films\\Some Film (2020)\\Some.Film.2020.1080p.mkv', 'Some.Film.2020.1080p.mkv'],
    ['C:/Users/dan/Downloads/file.mkv', 'file.mkv'],
    ['\\\\nas\\media\\Films\\file.mkv', 'file.mkv'],
    ['/mnt/media/films/Some Film (2020)/Some.Film.2020.mkv', 'Some.Film.2020.mkv'],
    ['/home/dan/downloads/file.mkv', 'file.mkv'],
    ['~/downloads/file.mkv', 'file.mkv'],
  ])('keeps only the file name of %s', (path, name) => {
    expect(scrubText(`File: ${path}`)).toBe(`File: ${name}`);
  });

  it('leaves release names and plain text alone', () => {
    const text = [
      'Some.Film.2020.MULTi.1080p.BluRay.x264-GROUP',
      '[SubsPlease] Show - 01 (1080p) [ABCD1234].mkv',
      'Audio: English / French, AC3/DTS 5.1, 1/2 of the files',
      'Title: Show S01E01-E02',
    ].join('\n');
    expect(scrubText(text)).toBe(text);
  });
});
