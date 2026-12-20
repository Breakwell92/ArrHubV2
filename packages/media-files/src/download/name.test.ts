import { describe, expect, it } from 'vitest';
import { cleanFileName, contentDisposition } from './name.js';

describe('cleanFileName', () => {
  it('keeps a good name as it is', () => {
    expect(cleanFileName('The Matrix (1999).mkv')).toBe('The Matrix (1999).mkv');
  });

  it('takes out folders, control characters and what Windows refuses', () => {
    expect(cleanFileName('../a/b\\c:d*e?"f"<g>|h\u0007.mp4')).toBe('a b c d e f g h.mp4');
    expect(cleanFileName('  ..hidden.mp4. ')).toBe('hidden.mp4');
    expect(cleanFileName('...')).toBe('video');
  });
});

describe('contentDisposition', () => {
  it('needs only filename for plain ASCII', () => {
    expect(contentDisposition('Heat (1995).mp4')).toBe('attachment; filename="Heat (1995).mp4"');
  });

  it('adds filename* for any other name, as RFC 6266 has it', () => {
    expect(contentDisposition('Amélie (2001).mkv')).toBe(
      `attachment; filename="Amelie (2001).mkv"; filename*=UTF-8''Am%C3%A9lie%20%282001%29.mkv`,
    );
    expect(contentDisposition('千と千尋の神隠し.mp4')).toBe(
      `attachment; filename="________.mp4"; filename*=UTF-8''${encodeURIComponent('千と千尋の神隠し')}.mp4`,
    );
  });

  it('never lets a quote or a new line into the header', () => {
    const header = contentDisposition('a"b\r\nSet-Cookie: x.mp4');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toBe('attachment; filename="a bSet-Cookie x.mp4"');
  });
});
