import {
  IndexerIdSchema,
  ReleaseIdSchema,
  ShortlistIdSchema,
  TitleIdSchema,
} from '@arrhub/contracts';
import type { ParsedRelease, Release, ReleasePick, Shortlist } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { manualChoices, tasteFromStore, tasteNote } from './taste.js';
import type { ChoiceFacts, ManualChoice, TasteStore } from './taste.js';

const gb = 1e9;
const facts = (sizeGb: number, extra: Partial<ChoiceFacts> = {}): ChoiceFacts => ({
  sizeBytes: sizeGb * gb,
  ...extra,
});
const choice = (chosen: ChoiceFacts, passedOver?: ChoiceFacts): ManualChoice => ({
  chosen,
  ...(passedOver && { passedOver }),
});

describe('tasteNote', () => {
  it('says nothing without choices, or when they agree with the rules', () => {
    expect(tasteNote([])).toBeUndefined();
    expect(tasteNote([choice(facts(4)), choice(facts(8))])).toBeUndefined();
  });

  it('needs at least two choices leaning the same way', () => {
    expect(tasteNote([choice(facts(2), facts(10))])).toBeUndefined();
    expect(tasteNote([choice(facts(2), facts(10)), choice(facts(3), facts(12))])).toBe(
      'prefers smaller files (from 2 manual choices)',
    );
  });

  it('says nothing when the choices are split', () => {
    const split = [
      choice(facts(2), facts(10)),
      choice(facts(3), facts(12)),
      choice(facts(20), facts(10)),
      choice(facts(22), facts(10)),
    ];
    expect(tasteNote(split)).toBeUndefined();
  });

  it('counts sizes within a fifth of each other as the same', () => {
    expect(tasteNote([choice(facts(9), facts(10)), choice(facts(9.5), facts(10))])).toBeUndefined();
  });

  it('notes resolution, seeders and favourite groups', () => {
    const note = tasteNote([
      choice(
        facts(20, { resolution: 2160, seeders: 300, group: 'FLUX' }),
        facts(8, { resolution: 1080, seeders: 50 }),
      ),
      choice(
        facts(25, { resolution: 2160, seeders: 200, group: 'FLUX' }),
        facts(9, { resolution: 1080, seeders: 20 }),
      ),
      choice(facts(5, { group: 'NTb' })),
    ]);
    expect(note).toBe(
      'prefers larger files, prefers higher resolutions, prefers more seeders and often picks ' +
        'releases by FLUX (from 3 manual choices)',
    );
  });
});

const titleId = TitleIdSchema.parse('00000000-0000-4000-8000-0000000000f1');
const shortlistId = ShortlistIdSchema.parse('00000000-0000-4000-8000-0000000000e1');
const releaseId = (n: number) =>
  ReleaseIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);

const parsed = (extra: Partial<ParsedRelease>): ParsedRelease => ({
  rawTitle: 'x',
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
  ...extra,
});

const release = (n: number, sizeGb: number, extra: Partial<ParsedRelease> = {}): Release => ({
  id: releaseId(n),
  releaseName: `Release.${String(n)}`,
  parsed: parsed(extra),
  indexerId: IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000aa'),
  downloadUrl: 'https://tracker.example/1',
  sizeBytes: sizeGb * gb,
  categories: [],
  attributes: {},
  createdAt: '2026-12-01T00:00:00.000Z',
});

const store = (picks: ReleasePick[], shortlist: Shortlist, releases: Release[]): TasteStore => ({
  picks: { listRecent: (pickedBy, limit) => (pickedBy === 'user' ? picks.slice(0, limit) : []) },
  shortlists: { get: (id) => (id === shortlist.id ? shortlist : undefined) },
  releases: { get: (id) => releases.find((r) => r.id === id) },
});

const pickOf = (n: number, withShortlist = true): ReleasePick => ({
  id: '00000000-0000-4000-8000-0000000000d1' as ReleasePick['id'],
  titleId,
  releaseId: releaseId(n),
  ...(withShortlist && { shortlistId }),
  reason: 'Chosen in an interactive search',
  pickedBy: 'user',
  createdAt: '2026-12-20T00:00:00.000Z',
});

describe('manualChoices', () => {
  const shortlist: Shortlist = {
    id: shortlistId,
    titleId,
    entries: [
      { releaseId: releaseId(1), score: 90, reasons: [], meetsRequirements: true, seeders: 10 },
      { releaseId: releaseId(2), score: 70, reasons: [], meetsRequirements: true, seeders: 400 },
    ],
    rejected: [],
    createdAt: '2026-12-20T00:00:00.000Z',
  };
  const releases = [
    release(1, 30, { resolution: 2160, releaseGroup: 'BIG' }),
    release(2, 4, { resolution: 1080, releaseGroup: 'NTb' }),
  ];

  it('sets each choice beside the top rule score of its shortlist', () => {
    const choices = manualChoices(
      store([pickOf(2), pickOf(1), pickOf(2, false)], shortlist, releases),
    );
    expect(choices).toEqual([
      {
        chosen: { sizeBytes: 4 * gb, resolution: 1080, seeders: 400, group: 'NTb' },
        passedOver: { sizeBytes: 30 * gb, resolution: 2160, seeders: 10, group: 'BIG' },
      },
      { chosen: { sizeBytes: 30 * gb, resolution: 2160, seeders: 10, group: 'BIG' } },
    ]);
  });

  it('makes the note from the store', () => {
    expect(tasteFromStore(store([pickOf(2), pickOf(2)], shortlist, releases))).toBe(
      'prefers smaller files, takes lower resolutions, prefers more seeders and often picks ' +
        'releases by NTb (from 2 manual choices)',
    );
  });
});
