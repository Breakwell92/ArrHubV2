import { IndexerIdSchema, ReleaseIdSchema } from '@arrhub/contracts';
import type { ParsedRelease, ShortlistEntry } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { rulePick, toPickRelease } from './pick.js';
import type { PickCandidate } from './pick.js';

const parsed: ParsedRelease = {
  rawTitle: 'Film.2020.1080p.WEB-DL-GRP',
  title: 'Film',
  alternativeTitles: [],
  seasons: [],
  episodes: [],
  absoluteEpisodes: [],
  complete: false,
  audioLanguages: [],
  subtitleLanguages: [],
  languageTokens: [],
  proper: false,
  repack: false,
};

const candidate = (n: number, score: number): PickCandidate => {
  const releaseId = ReleaseIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);
  const entry: ShortlistEntry = { releaseId, score, reasons: [], meetsRequirements: true };
  return {
    release: {
      id: releaseId,
      releaseName: parsed.rawTitle,
      parsed,
      indexerId: IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000aa'),
      sizeBytes: 1,
    },
    entry,
  };
};

describe('rulePick', () => {
  it('takes the top rule score when auto-pick is on, as it is by default', async () => {
    const decision = await rulePick().pick({
      mediaType: 'film',
      candidates: [candidate(1, 80), candidate(2, 60)],
    });
    expect(decision).toMatchObject({ action: 'grab', pickedBy: 'rules', reason: /80 of 100/ });
    expect(decision.action === 'grab' && decision.releaseId).toBe(candidate(1, 0).release.id);
  });

  it('asks when auto-pick is off', async () => {
    const decision = await rulePick({ autoPickClosest: () => false }).pick({
      mediaType: 'film',
      candidates: [candidate(1, 80)],
    });
    expect(decision).toMatchObject({ action: 'ask', kind: 'approval_required' });
  });
});

describe('toPickRelease', () => {
  it('keeps release data only', () => {
    const { release } = candidate(1, 0);
    const withMore = { ...release, titleId: 'x', overview: 'A film about...', downloadUrl: 'x' };
    expect(Object.keys(toPickRelease(withMore)).sort()).toEqual(
      ['id', 'indexerId', 'parsed', 'releaseName', 'sizeBytes'].sort(),
    );
  });
});
