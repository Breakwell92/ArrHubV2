import { describe, expect, it } from 'vitest';
import { readLanguageList } from './language-names.js';

describe('readLanguageList', () => {
  it.each([
    ['Japanese 2.0 FLAC, English 5.1 AAC', ['ja', 'en']],
    ['ja, en', ['ja', 'en']],
    ['en-GB', ['en']],
    ['JPN / ENG', ['ja', 'en']],
    ['Japanese and English', ['ja', 'en']],
    ['Spanish (Latin America)', ['es']],
    ['Русский AC3 5.1 (Дубляж)', ['ru']],
    ['русские и английские', ['ru', 'en']],
    ['English, English (Signs)', ['en']],
    ['AAC 2.0', []],
    // Two-letter words only count on their own.
    ['it is not here', []],
  ])('reads %s', (text, expected) => {
    expect(readLanguageList(text)).toEqual(expected);
  });
});
