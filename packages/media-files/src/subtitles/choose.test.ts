import { describe, expect, it } from 'vitest';
import { chooseSubtitle } from './choose.js';
import type { SubtitleAttributes, SubtitleResult } from './client.js';

let next = 1;
const result = (attributes: Partial<SubtitleAttributes> = {}): SubtitleResult => {
  const id = next++;
  return {
    id: String(id),
    attributes: {
      language: 'en',
      download_count: 10,
      files: [{ file_id: id * 100 }],
      ...attributes,
    },
  };
};

describe('chooseSubtitle', () => {
  it('prefers a hash match, then a trusted uploader, then no hearing-impaired notes, then downloads', () => {
    const popular = result({ download_count: 900 });
    const plain = result({ download_count: 5 });
    const hearingImpaired = result({ download_count: 9000, hearing_impaired: true });
    const trusted = result({ from_trusted: true, download_count: 1 });
    const hash = result({ moviehash_match: true, download_count: 0, hearing_impaired: true });
    expect(chooseSubtitle([plain, popular])?.subtitleId).toBe(popular.id);
    expect(chooseSubtitle([hearingImpaired, popular])?.subtitleId).toBe(popular.id);
    expect(chooseSubtitle([popular, trusted])?.subtitleId).toBe(trusted.id);
    expect(chooseSubtitle([popular, trusted, hash])).toMatchObject({
      subtitleId: hash.id,
      fileId: Number(hash.id) * 100,
      hashMatch: true,
      hearingImpaired: true,
    });
  });

  it('leaves out other languages, machine and AI translations, foreign parts and CD sets', () => {
    expect(
      chooseSubtitle([
        result({ language: 'fr' }),
        result({ machine_translated: true }),
        result({ ai_translated: true }),
        result({ foreign_parts_only: true }),
        result({ files: [{ file_id: 1 }, { file_id: 2 }] }),
        result({ files: [] }),
      ]),
    ).toBeUndefined();
    expect(chooseSubtitle([result({ language: 'en-US' })])).toBeDefined();
  });

  it('chooses nothing from nothing', () => {
    expect(chooseSubtitle([])).toBeUndefined();
  });
});
