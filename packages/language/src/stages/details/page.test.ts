import { describe, expect, it } from 'vitest';
import { readDescription } from './page.js';

describe('readDescription', () => {
  it('reads the description and leaves out the comments', () => {
    const html = `<html><body><nav>Language: English</nav>
      <div id="torrent-description">Audio: Japanese &amp; English<br>Subs: none</div>
      <div id="comments">Audio: Spanish</div></body></html>`;
    expect(readDescription(html)).toBe('Audio: Japanese & English\nSubs: none');
  });

  it('falls back to the body', () => {
    expect(readDescription('<html><head><title>x</title></head><body><p>Hi&#33;</p></body>')).toBe(
      'Hi!',
    );
  });

  it('puts labels beside their values', () => {
    const html = `<body><dl><dt>Audio</dt> <dd>Japanese</dd></dl>
      <table><tr><th>Subtitles</th><td>English</td></tr></table>
      <div title="Language"><span></span> English 2.0</div></body>`;
    expect(readDescription(html).split('\n').filter(Boolean)).toEqual([
      'Audio: Japanese',
      'Subtitles: English',
      'Language: English 2.0',
    ]);
  });

  it('drops scripts and styles', () => {
    expect(
      readDescription('<body><script>var a = "Audio: x";</script><style>p{}</style>ok</body>'),
    ).toBe('ok');
  });

  it('reads a JSON description', () => {
    expect(readDescription('{"descr":"Audio: English\\r\\nSubs: French"}')).toBe(
      'Audio: English\nSubs: French',
    );
    expect(readDescription('{"name":"x"}')).toBe('');
  });

  it('keeps escaped markup as text', () => {
    expect(readDescription('<body><pre>&lt;b&gt;Audio&lt;/b&gt;</pre></body>')).toBe(
      '<b>Audio</b>',
    );
  });
});
