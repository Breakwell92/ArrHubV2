import { describe, expect, it } from 'vitest';
import { includesSecret, mayHoldSecret, secretsIn } from './secrets.js';

const hash = '9fb267cff5ae5603f07a347676ec3bf3e35f75e1';

describe('secretsIn', () => {
  it('finds keys by their names', () => {
    const url =
      'https://me:hunter22@site.example/dl?id=1234567&passkey=123456&jackett_apikey=abcdef&r=777777';
    expect(secretsIn(url)).toEqual(['123456', 'abcdef', '777777', 'hunter22']);
    expect(secretsIn('https://site.example/dl?id=1234567&token=1')).toEqual([]);
    expect(secretsIn('not a link')).toEqual([]);
  });
});

describe('includesSecret', () => {
  it('sees through encoding and letter case', () => {
    expect(includesSecret('https://x.example/?k=A%2Fb%2Bcde', ['a/b+cde'])).toBe(true);
    expect(includesSecret('100% plain', ['a/b+cde'])).toBe(false);
  });
});

describe('mayHoldSecret', () => {
  it.each([
    'https://site.example/rss/0123456789abcdef0123456789abcdef/1',
    'https://site.example/view?id=5&torrent_pass=abcdef',
    `https://site.example/t/${hash}`,
  ])('suspects %s', (text) => {
    expect(mayHoldSecret(text, [])).toBe(true);
  });

  it.each([
    'https://site.example/details.php?id=11515&hit=1',
    'https://site.example/view/finfags-_frame_arms_girl_07_-1280x720_tv_aac-_-1262b6f7-mkv.123451',
    'English, Japanese',
  ])('allows %s', (text) => {
    expect(mayHoldSecret(text, [])).toBe(false);
  });

  it("allows the release's own info hash", () => {
    expect(mayHoldSecret(`https://site.example/t/${hash.toUpperCase()}`, [], hash)).toBe(false);
  });
});
