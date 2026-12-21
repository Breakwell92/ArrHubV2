import { IndexerIdSchema } from '@arrhub/contracts';
import type {
  AttentionItem,
  AttentionItemId,
  DownloadItemId,
  GrabId,
  HistoryEvent,
  LanguageCode,
  LanguageSignal,
  LanguageStage,
  LanguageStageRelease,
  LanguageVerdict,
  ReleaseId,
  ServerEvent,
  Title,
  TitleId,
} from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { defaultLanguageSettings } from '../../preferences/preferences.js';
import { mergeSignals } from '../../verdict/merge.js';
import { PostDownloadCheck } from './check.js';
import type { PostCheckInput, PostCheckOutcome, PostDownloadCheckDeps } from './check.js';

const at = '2026-12-21T10:00:00.000Z';
const code = (value: string) => value as LanguageCode;
const titleId = '0b5c3a52-8d0c-4c4e-9f0e-0000000000a1' as TitleId;
const grabId = '0b5c3a52-8d0c-4c4e-9f0e-0000000000b1' as GrabId;

const title: Title = {
  id: titleId,
  mediaType: 'anime',
  title: 'Sintel',
  alternativeTitles: [],
  externalIds: {},
  monitored: true,
  waitForMatch: false,
  createdAt: at,
  updatedAt: at,
};

const release: LanguageStageRelease = {
  id: '0b5c3a52-8d0c-4c4e-9f0e-0000000000c1' as ReleaseId,
  titleId,
  parsed: {
    rawTitle: '[Group] Sintel (Dual Audio)',
    alternativeTitles: [],
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    releaseGroup: 'Group',
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: ['Dual Audio'],
    proper: false,
    repack: false,
  },
  releaseName: '[Group] Sintel (Dual Audio)',
  indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
  guid: 'guid-1',
  sizeBytes: 1,
  categories: [5070],
  attributes: { seeders: ['1'] },
  createdAt: at,
};

const input: PostCheckInput = {
  title,
  release,
  download: {
    id: '0b5c3a52-8d0c-4c4e-9f0e-0000000000d1' as DownloadItemId,
    grabId,
    torrentName: release.releaseName,
  },
  files: [{ sourcePath: '/downloads/Sintel/01.mkv' }],
};

const signal = (
  stage: LanguageStage,
  audio: string[],
  subtitles: string[] = [],
  confidence = 0.95,
): LanguageSignal => ({
  stage,
  audioLanguages: audio.map(code),
  subtitleLanguages: subtitles.map(code),
  confidence,
  reasons: [`${stage} said so`],
  checkedAt: at,
});

const verdictOf = (...signals: LanguageSignal[]): LanguageVerdict => {
  const verdict = mergeSignals(signals, at);
  if (!verdict) throw new Error('no signals');
  return verdict;
};

const claim = signal('release_name', ['ja', 'en'], ['en'], 0.85);

function setup(
  verdict: LanguageVerdict | undefined | Error,
  more: Partial<PostDownloadCheckDeps> = {},
) {
  const attention: AttentionItem[] = [];
  const history: Omit<HistoryEvent, 'id' | 'createdAt'>[] = [];
  const events: ServerEvent[] = [];
  const failed: { grabId: GrabId; reason: string }[] = [];
  const outcomes: PostCheckOutcome[] = [];
  const judged: unknown[] = [];
  const deps: PostDownloadCheckDeps = {
    judge: (_release, context) => {
      judged.push(context);
      return verdict instanceof Error ? Promise.reject(verdict) : Promise.resolve(verdict);
    },
    settings: () => defaultLanguageSettings,
    // The list keeps one item for each release and announces it each time, as AttentionList does.
    attention: {
      raise: (item, details = {}) => {
        const open = attention.find(
          (made) => !made.resolved && made.kind === item.kind && made.releaseId === item.releaseId,
        );
        const made: AttentionItem = open ?? {
          ...item,
          id: `0b5c3a52-8d0c-4c4e-9f0e-00000000000${String(attention.length)}` as AttentionItemId,
          resolved: false,
          createdAt: at,
          updatedAt: at,
        };
        if (!open) attention.push(made);
        events.push({
          type: 'attention_added',
          item: {
            ...made,
            ...(details.titleName && { titleName: details.titleName }),
            releases: [...(details.releases ?? [])],
          },
          openCount: attention.filter(({ resolved }) => !resolved).length,
        });
        return made;
      },
    },
    store: {
      history: {
        add: (event) => {
          history.push(event);
          return { ...event, id: 'h' as HistoryEvent['id'], createdAt: at };
        },
      },
    },
    events: { publish: (event) => events.push(event) },
    blocklistAndSearch: (id, reason) => {
      failed.push({ grabId: id, reason });
      return Promise.resolve();
    },
    recordOutcome: (outcome) => outcomes.push(outcome),
    ...more,
  };
  return {
    check: new PostDownloadCheck(deps),
    attention,
    history,
    events,
    failed,
    outcomes,
    judged,
  };
}

describe('PostDownloadCheck', () => {
  it('judges the downloaded files with the title’s preference', async () => {
    const { check, judged } = setup(undefined);
    await check.run(input);
    expect(judged).toEqual([
      {
        title: { mediaType: 'anime', title: 'Sintel' },
        preference: 'english_preferred',
        downloadedFiles: ['/downloads/Sintel/01.mkv'],
      },
    ]);
  });

  it('continues with the verdict when the file is right, and records the claim as correct', async () => {
    const verdict = verdictOf(claim, signal('downloaded_file_check', ['ja', 'en'], ['en']));
    const { check, history, events, failed, outcomes, attention } = setup(verdict);
    expect(await check.run(input)).toEqual({ action: 'continue', verdict });
    expect(history).toEqual([
      {
        type: 'language_check_passed',
        titleId,
        releaseId: release.id,
        grabId,
        message:
          '[Group] Sintel (Dual Audio): The file has Japanese and English audio and English subtitles',
      },
    ]);
    expect(events).toEqual([
      { type: 'language_check', titleId, releaseId: release.id, passed: true, verdict },
    ]);
    expect(outcomes).toEqual([
      expect.objectContaining({
        correct: true,
        releaseGroup: 'Group',
        claimed: expect.objectContaining({ decidingStage: 'release_name' }) as unknown,
        found: verdict,
        release,
        title,
      }),
    ]);
    expect(failed).toEqual([]);
    expect(attention).toEqual([]);
  });

  it('continues without a verdict when nothing could be said', async () => {
    const { check, history, events } = setup(undefined);
    expect(await check.run(input)).toEqual({ action: 'continue' });
    expect(history).toEqual([]);
    expect(events).toEqual([]);
  });

  it('keeps the earlier verdict when the file check had nothing to say', async () => {
    const verdict = verdictOf(claim);
    const { check, history } = setup(verdict);
    expect(await check.run(input)).toEqual({ action: 'continue', verdict });
    expect(history).toEqual([]);
  });

  it('lets the import go on when the check fails', async () => {
    const warnings: string[] = [];
    const { check } = setup(new Error('boom'), {
      log: { info: () => undefined, warn: (_details, message) => warnings.push(message) },
    });
    expect(await check.run(input)).toEqual({ action: 'continue' });
    expect(warnings).toEqual(['the post-download language check could not run']);
  });

  it('fails a wrong file: pauses, blocklists and searches again, records the mistake, and asks', async () => {
    const verdict = verdictOf(claim, signal('downloaded_file_check', ['ja'], ['en']));
    const { check, history, events, failed, outcomes, attention } = setup(verdict, {
      // English or nothing.
      settings: () => ({ ...defaultLanguageSettings, animeDefault: 'english_required' }),
    });
    const reason = 'The file has Japanese audio and English subtitles, but English audio is wanted';
    expect(await check.run(input)).toEqual({
      action: 'pause',
      reason: `${reason}. Blocklisted, and searching again`,
    });
    expect(failed).toEqual([{ grabId, reason }]);
    expect(history).toEqual([
      {
        type: 'language_check_failed',
        titleId,
        releaseId: release.id,
        grabId,
        message: `[Group] Sintel (Dual Audio): ${reason}. Wrong claim by Group`,
      },
    ]);
    expect(outcomes).toEqual([expect.objectContaining({ correct: false, releaseGroup: 'Group' })]);
    expect(attention).toEqual([
      expect.objectContaining({
        titleId,
        kind: 'failed_check',
        releaseId: release.id,
        message: `${reason}. Blocklisted, and searching again`,
        confidence: 0.95,
        verdict,
        offers: [],
      }),
    ]);
    expect(events).toEqual([
      { type: 'language_check', titleId, releaseId: release.id, passed: false, verdict },
      {
        type: 'attention_added',
        item: expect.objectContaining({
          kind: 'failed_check',
          titleName: 'Sintel',
          releases: [
            expect.not.objectContaining({ guid: 'guid-1', categories: [5070] }) as unknown,
          ],
        }) as unknown,
        openCount: 1,
      },
    ]);
    const added = events[1];
    if (added?.type !== 'attention_added') throw new Error('no attention_added');
    expect(added.item.releases[0]).toMatchObject({
      id: release.id,
      verdict,
      languageMatch: 'no_match',
    });
    expect(Object.keys(added.item.releases[0] ?? {})).not.toContain('attributes');
  });

  it('still pauses and asks when the release cannot be failed', async () => {
    const verdict = verdictOf(signal('downloaded_file_check', ['de']));
    const { check, attention } = setup(verdict, {
      blocklistAndSearch: () => Promise.reject(new Error('the database is locked')),
    });
    const decision = await check.run(input);
    expect(decision).toMatchObject({ action: 'pause' });
    expect(attention[0]?.message).toMatch(/It could not be blocklisted: the database is locked$/);
  });

  it('holds an unsure wrong result for a choice, and removes nothing', async () => {
    const verdict = verdictOf(signal('downloaded_file_check', ['ja'], [], 0.6));
    const { check, failed, outcomes, attention, history } = setup(verdict);
    const decision = await check.run(input);
    expect(decision).toEqual({
      action: 'pause',
      reason:
        'The file has Japanese audio and no subtitles, but English audio, or the original audio with English subtitles is wanted. The check is unsure, so the import waits for a choice',
    });
    expect(failed).toEqual([]);
    expect(outcomes).toEqual([]);
    expect(attention).toHaveLength(1);
    expect(history[0]?.type).toBe('language_check_failed');
  });

  it('lets an unsure but matching file through', async () => {
    const verdict = verdictOf(signal('downloaded_file_check', ['en'], [], 0.6));
    const { check } = setup(verdict);
    expect(await check.run(input)).toEqual({ action: 'continue', verdict });
  });

  it('raises the release through the attention list each time it fails', async () => {
    const verdict = verdictOf(signal('downloaded_file_check', ['ja'], [], 0.6));
    const { check, attention, events } = setup(verdict);
    await check.run(input);
    await check.run(input);
    expect(attention).toHaveLength(1);
    expect(events.filter(({ type }) => type === 'attention_added')).toHaveLength(2);
  });

  it('passes anything when any language will do', async () => {
    const verdict = verdictOf(signal('downloaded_file_check', ['de']));
    const { check, failed } = setup(verdict);
    const film = { ...input, title: { ...title, mediaType: 'film' as const } };
    expect(await check.run(film)).toEqual({ action: 'continue', verdict });
    expect(failed).toEqual([]);
  });

  it('uses the title’s original language', async () => {
    const verdict = verdictOf(signal('downloaded_file_check', ['ko'], ['en']));
    const { check } = setup(verdict, {
      settings: () => ({ ...defaultLanguageSettings, animeDefault: 'original_preferred' }),
    });
    const japanese = { ...input, title: { ...title, originalLanguage: code('ja') } };
    expect(await check.run(japanese)).toMatchObject({ action: 'pause' });
  });

  it('keeps going when recording the outcome throws', async () => {
    const verdict = verdictOf(signal('downloaded_file_check', ['en']));
    const { check } = setup(verdict, {
      recordOutcome: () => {
        throw new Error('no store');
      },
    });
    expect(await check.run(input)).toEqual({ action: 'continue', verdict });
  });

  it('rethrows when aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const { check } = setup(new Error('aborted'));
    await expect(check.run(input, { signal: controller.signal })).rejects.toThrow('stopped');
  });
});
