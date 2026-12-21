import { LanguageCodeSchema, ReleaseSchema, TitleSchema } from '@arrhub/contracts';
import type {
  LanguagePreference,
  LanguageStage,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageVerdict,
  LibraryItem,
  MediaType,
  Release,
  ReleaseId,
} from '@arrhub/contracts';
import type { VerdictStore } from '@arrhub/language';
import { describe, expect, it } from 'vitest';
import type { EvaluateContext, Evaluation, Found } from '../orchestrator/evaluate.js';
import { rulePick, toPickRelease } from '../orchestrator/pick.js';
import type { PickInput } from '../orchestrator/pick.js';
import { LanguageGate } from './gate.js';
import type { AutoGrab } from './gate.js';
import { languagePipelines } from './pipelines.js';

const at = '2026-12-21T00:00:00.000Z';
const titleId = '10000000-0000-4000-8000-000000000001';

type Says = Record<string, [audio: string[], subtitles: string[], confidence: number]>;

/** A fake stage that says what `says` holds for each release name, and keeps the names it read. */
const stage = (id: LanguageStage, costTier: number, says: Says) => {
  const read: string[] = [];
  const plugin: LanguageStagePlugin = {
    id,
    costTier,
    evaluate: (release: LanguageStageRelease) => {
      read.push(release.releaseName);
      const said = says[release.releaseName];
      if (!said) return Promise.resolve(undefined);
      const [audio, subtitles, confidence] = said;
      return Promise.resolve({
        signal: {
          stage: id,
          audioLanguages: audio.map((code) => LanguageCodeSchema.parse(code)),
          subtitleLanguages: subtitles.map((code) => LanguageCodeSchema.parse(code)),
          confidence,
          reasons: ['a fake stage said so'],
          checkedAt: at,
        },
      });
    },
  };
  return { plugin, read };
};

class MemoryVerdicts implements VerdictStore {
  readonly rows = new Map<ReleaseId, LanguageVerdict>();
  getVerdict(id: ReleaseId) {
    return this.rows.get(id);
  }
  saveVerdict(id: ReleaseId, verdict: LanguageVerdict) {
    this.rows.set(id, verdict);
    return true;
  }
}

const itemOf = (mediaType: MediaType, languagePreference?: LanguagePreference): LibraryItem => ({
  title: TitleSchema.parse({
    id: titleId,
    mediaType,
    title: 'Show',
    alternativeTitles: [],
    externalIds: { anilist: '1' },
    monitored: true,
    waitForMatch: false,
    createdAt: at,
    updatedAt: at,
    ...(languagePreference && { languagePreference }),
  }),
  episodes: [],
});

let count = 0;
const release = (name: string, seeders: number, quality = 'WEBDL-1080p'): Release =>
  ReleaseSchema.parse({
    id: `40000000-0000-4000-8000-0000000000${String((count += 1)).padStart(2, '0')}`,
    titleId,
    parsed: {
      rawTitle: name,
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
      quality,
    },
    releaseName: name,
    indexerId: '00000000-0000-4000-8000-00000000000a',
    downloadUrl: 'magnet:?xt=urn:btih:secret',
    sizeBytes: 2 * 1024 ** 3,
    seeders,
    categories: [5070],
    attributes: {},
    createdAt: at,
  });

const found = (...releases: Release[]): Found[] =>
  releases.map((r) => ({ release: r, match: { matches: true, episodes: [] } }));

const contextOf = (item: LibraryItem): EvaluateContext => ({
  item,
  scope: { kind: 'title' },
  profile: { allowedQualities: ['WEBDL-1080p'], sizeLimits: [] },
  minSeeders: () => 1,
  blocklist: [],
});

const nameSays: Says = {
  Raw: [['ja'], [], 0.9],
  Subbed: [['ja'], ['en'], 0.9],
  Dub: [['en'], [], 0.9],
  Unsure: [['en'], [], 0.5],
};

const setUp = (
  options: {
    fileList?: Says;
    autoGrab?: AutoGrab;
    item?: LibraryItem;
    vpn?: () => Promise<{ ok: boolean; message?: string }>;
  } = {},
) => {
  const held: string[] = [];
  const name = stage('release_name', 0, nameSays);
  const files = stage('file_list', 2, options.fileList ?? {});
  const pipelines = languagePipelines({
    stages: [name.plugin, files.plugin],
    store: new MemoryVerdicts(),
  });
  const gate = new LanguageGate({
    ...pipelines,
    ...(options.autoGrab && { autoGrab: () => options.autoGrab }),
    checkVpn: options.vpn ?? (() => Promise.resolve({ ok: true })),
    held: {
      hold: (id) => held.push(`hold ${id}`),
      drop: (id) => Promise.resolve(void held.push(`drop ${id}`)),
    },
  });
  const item = options.item ?? itemOf('anime');
  const search = gate.forSearch(item, { kind: 'title' });
  return { name, files, search, held, context: contextOf(item) };
};

const pickInput = (all: Found[], evaluation: Evaluation): PickInput => ({
  mediaType: 'anime',
  candidates: evaluation.entries.map((entry) => {
    const { release: r } = all.find((f) => f.release.id === entry.releaseId) ?? {};
    if (!r) throw new Error('not found');
    return { release: toPickRelease(r), entry };
  }),
});

describe('the language filter', () => {
  it('refuses a sure wrong language, and ranks a fallback below a match and the unsure last', async () => {
    const raw = release('Raw', 500);
    const subbed = release('Subbed', 400);
    const dub = release('Dub', 5);
    const unknown = release('Unknown', 300);
    const { search, context } = setUp();
    // An anime with no preference of its own follows the anime default, English preferred.
    expect(search.preference).toBe('english_preferred');

    const result = await search.evaluate(found(raw, subbed, dub, unknown), context);
    expect(result.entries.map((e) => e.releaseId)).toEqual([dub.id, subbed.id, unknown.id]);
    expect(result.rejected).toEqual([
      {
        releaseId: raw.id,
        code: 'language',
        reason: 'Japanese audio and no subtitles known (90% sure): not English preferred',
      },
    ]);
    const [, fallback, unsure] = result.entries;
    expect(fallback?.reasons[0]).toBe(
      'Only a fallback for English preferred: Japanese audio and English subtitles (90% sure)',
    );
    expect(fallback?.verdict?.audioLanguages).toEqual(['ja']);
    expect(unsure?.reasons[0]).toBe('Language unsure: Nothing says what language it is in');

    // Each judged release shows its verdict and how it meets the preference.
    const shown = new Map(result.releases.map((r) => [r.id, r]));
    expect(shown.get(dub.id)).toMatchObject({
      languageMatch: 'match',
      verdict: { confidence: 0.9 },
    });
    expect(shown.get(subbed.id)?.languageMatch).toBe('fallback');
    expect(shown.get(raw.id)?.languageMatch).toBe('no_match');
    expect(shown.get(unknown.id)?.languageMatch).toBeUndefined();
  });

  it('judges only what passes the other filters', async () => {
    const { search, context, name, files } = setUp();
    await search.evaluate(found(release('Dub', 10), release('Raw', 10, 'WEBDL-720p')), context);
    expect(name.read).toEqual(['Dub']);
    // The file list waits for the grab.
    expect(files.read).toEqual([]);
  });

  it('judges nothing under any language, and follows a title of its own', async () => {
    const film = setUp({ item: itemOf('film') });
    expect(film.search.preference).toBe('any');
    const all = await film.search.evaluate(found(release('Raw', 10)), film.context);
    expect(all.entries).toHaveLength(1);
    expect(film.name.read).toEqual([]);

    const own = setUp({ item: itemOf('film', 'english_required') });
    const result = await own.search.evaluate(found(release('Raw', 10)), own.context);
    expect(result.rejected.map((r) => r.code)).toEqual(['language']);
  });
});

describe('the confidence policy', () => {
  it('grabs a sure pick, with its verdict', async () => {
    const { search, context } = setUp();
    const all = found(release('Dub', 10));
    const evaluation = await search.evaluate(all, context);
    const decision = await search.guard(rulePick()).pick(pickInput(all, evaluation));
    expect(decision).toMatchObject({
      action: 'grab',
      releaseId: all[0]?.release.id,
      reason: expect.stringMatching(
        /^The top rule score, .+\. Language: English audio and no subtitles known \(90% sure\)$/,
      ) as string,
      verdict: { audioLanguages: ['en'] },
    });
  });

  it('asks about every pick under "always ask"', async () => {
    const { search, context } = setUp({ autoGrab: 'always_ask' });
    const all = found(release('Dub', 10));
    const evaluation = await search.evaluate(all, context);
    const decision = await search.guard(rulePick()).pick(pickInput(all, evaluation));
    expect(decision).toMatchObject({
      action: 'ask',
      kind: 'approval_required',
      releaseId: all[0]?.release.id,
    });
    expect(decision.reason).toMatch(/^"Always ask" is on\. V2 would grab Dub/);
  });

  it('runs the file list on an unsure pick only, and grabs when it makes it sure', async () => {
    const { search, context, files, held } = setUp({ fileList: { Unsure: [['en'], [], 0.95] } });
    const all = found(release('Unsure', 10));
    const evaluation = await search.evaluate(all, context);
    expect(files.read).toEqual([]);
    const decision = await search.guard(rulePick()).pick(pickInput(all, evaluation));
    expect(files.read).toEqual(['Unsure']);
    // Its torrent is kept for the grab to take.
    expect(held).toEqual([`hold ${String(all[0]?.release.id)}`]);
    expect(decision).toMatchObject({ action: 'grab', verdict: { decidingStage: 'file_list' } });
  });

  it('holds a pick that stays unsure for Needs attention', async () => {
    const { search, context, held } = setUp();
    const all = found(release('Unsure', 10));
    const evaluation = await search.evaluate(all, context);
    const decision = await search.guard(rulePick()).pick(pickInput(all, evaluation));
    const id = String(all[0]?.release.id);
    expect(held).toEqual([`hold ${id}`, `drop ${id}`]);
    expect(decision).toMatchObject({
      action: 'ask',
      kind: 'low_confidence',
      confidence: 0.5,
      releaseId: all[0]?.release.id,
      verdict: { audioLanguages: ['en'] },
    });
  });

  it('looks inside no torrent unless the VPN check passes, and says why', async () => {
    const fileList: Says = { Unsure: [['en'], [], 0.95] };
    const failing = () => Promise.resolve({ ok: false, message: 'wg0 is down' });
    const broken = () => Promise.reject(new Error('no answer'));
    for (const [vpn, why] of [
      [failing, 'wg0 is down'],
      [broken, 'it could not run (no answer)'],
    ] as const) {
      const { search, context, files, held } = setUp({ fileList, vpn });
      const all = found(release('Unsure', 10));
      const evaluation = await search.evaluate(all, context);
      const decision = await search.guard(rulePick()).pick(pickInput(all, evaluation));
      expect(files.read).toEqual([]);
      expect(held).toEqual([]);
      expect(decision).toMatchObject({ action: 'ask', kind: 'low_confidence', confidence: 0.5 });
      expect(decision.reason).toContain(
        `The torrent was not checked, as the VPN check failed: ${why}`,
      );
    }
  });

  it('passes over a pick the file list shows is the wrong language', async () => {
    const fileList: Says = { Unknown: [['ja'], [], 0.95] };
    const { search, context } = setUp({ fileList });
    const all = found(release('Unknown', 500), release('Subbed', 10));
    const evaluation = await search.evaluate(all, context);
    // The sure fallback ranks above the unknown release, so the unknown one is never checked.
    expect(evaluation.entries.map((e) => e.releaseId)).toEqual([
      all[1]?.release.id,
      all[0]?.release.id,
    ]);

    const skipFirst = await search
      .guard({
        pick: (input) =>
          Promise.resolve({
            action: 'grab',
            releaseId: input.candidates.at(-1)?.release.id as ReleaseId,
            pickedBy: 'ai',
            reason: 'The AI chose the last',
          }),
      })
      .pick(pickInput(all, evaluation));
    // The last was the wrong language, so it asked again without it and got the fallback.
    expect(skipFirst).toMatchObject({ action: 'grab', releaseId: all[1]?.release.id });
  });
});
