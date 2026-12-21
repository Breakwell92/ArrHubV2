import { randomUUID } from 'node:crypto';
import { LanguageCodeSchema } from '@arrhub/contracts';
import type {
  LanguageVerdict,
  ReleaseId,
  SearchRelease,
  ServerEvent,
  ShortlistEntry,
  TitleId,
} from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { AttentionList, releaseIdsOf } from './list.js';
import { MemoryAttentionStore } from './testing.js';

const stamp = () => '2026-12-21T12:00:00.000Z';
const titleId = randomUUID() as TitleId;
const releaseA = randomUUID() as ReleaseId;
const releaseB = randomUUID() as ReleaseId;

const entry = (releaseId: ReleaseId): ShortlistEntry => ({
  releaseId,
  score: 50,
  reasons: [],
  meetsRequirements: false,
});

const verdict = (confidence: number): LanguageVerdict => ({
  audioLanguages: [LanguageCodeSchema.parse('en')],
  subtitleLanguages: [],
  confidence,
  decidingStage: 'release_name',
  reasons: ['the name'],
  signals: [],
  checkedAt: stamp(),
});

const setUp = () => {
  const store = new MemoryAttentionStore(stamp);
  const events: ServerEvent[] = [];
  const list = new AttentionList({
    store,
    events: { publish: (event) => events.push(event) },
    titleName: (id) => (id === titleId ? 'Heat' : undefined),
    releases: (item) =>
      releaseIdsOf(item).map((id) => ({ id, releaseName: `name-${id}` }) as SearchRelease),
  });
  return { store, events, list };
};

describe('AttentionList', () => {
  it('adds an item and announces it with the open count', () => {
    const { list, events } = setUp();
    const item = list.raise({
      titleId,
      kind: 'nothing_meets_requirements',
      message: 'Nothing meets the requirements',
      offers: [entry(releaseA), entry(releaseB)],
    });
    expect(item).toMatchObject({ resolved: false, titleId });
    expect(events).toEqual([
      {
        type: 'attention_added',
        item: expect.objectContaining({ id: item.id, titleName: 'Heat' }) as object,
        openCount: 1,
      },
    ]);
    const [added] = events;
    expect(added?.type === 'attention_added' && added.item.releases).toHaveLength(2);
  });

  it('refreshes the open item of the same kind in place, clearing what is gone', () => {
    const { list, store, events } = setUp();
    const first = list.raise({
      titleId,
      kind: 'low_confidence',
      message: 'Unsure',
      releaseId: releaseA,
      confidence: 0.5,
      verdict: verdict(0.5),
      offers: [entry(releaseA)],
    });
    const second = list.raise({
      titleId,
      kind: 'low_confidence',
      message: 'Still unsure',
      releaseId: releaseB,
      confidence: 0.4,
      offers: [entry(releaseB)],
    });
    expect(second.id).toBe(first.id);
    expect(store.rows).toHaveLength(1);
    expect(second).toMatchObject({ message: 'Still unsure', releaseId: releaseB, confidence: 0.4 });
    expect(second.verdict).toBeUndefined();
    expect(events.map(({ type }) => type)).toEqual(['attention_added', 'attention_added']);
  });

  it('keeps one choice open per title: a new question resolves the old one', () => {
    const { list, store, events } = setUp();
    const old = list.raise({
      titleId,
      kind: 'ai_unreachable',
      message: 'No AI',
      offers: [entry(releaseA)],
    });
    const next = list.raise({
      titleId,
      kind: 'nothing_meets_requirements',
      message: 'Nothing fits',
      offers: [],
    });
    expect(store.get(old.id)?.resolved).toBe(true);
    expect(store.listOpen(titleId)).toEqual([next]);
    expect(events.map(({ type }) => type)).toEqual([
      'attention_added',
      'attention_resolved',
      'attention_added',
    ]);
    // A different group, such as a failed check, stays beside it.
    list.raise({
      titleId,
      kind: 'failed_check',
      message: 'Wrong',
      releaseId: releaseA,
      offers: [],
    });
    expect(store.listOpen(titleId)).toHaveLength(2);
    // One failed check for each release, refreshed when the same one fails again.
    list.raise({
      titleId,
      kind: 'failed_check',
      message: 'Wrong',
      releaseId: releaseB,
      offers: [],
    });
    list.raise({
      titleId,
      kind: 'failed_check',
      message: 'Again',
      releaseId: releaseB,
      offers: [],
    });
    expect(store.listOpen(titleId)).toHaveLength(3);
  });

  it('keeps items of other titles and of the server apart', () => {
    const { list, store } = setUp();
    const other = randomUUID() as TitleId;
    list.raise({ titleId, kind: 'approval_required', message: 'Ask', offers: [entry(releaseA)] });
    list.raise({ titleId: other, kind: 'approval_required', message: 'Ask', offers: [] });
    list.raise({ kind: 'vpn_check_failed', message: 'wg0 is down', offers: [] });
    list.raise({ kind: 'vpn_check_failed', message: 'wg0 is still down', offers: [] });
    expect(store.countOpen()).toBe(3);
  });

  it('resolves once, keeps the item as history, and announces it once', () => {
    const { list, events } = setUp();
    const item = list.raise({ titleId, kind: 'failed_check', message: 'Bad', offers: [] });
    const resolved = list.resolve(item.id);
    expect(resolved).toMatchObject({ resolved: true, resolvedAt: stamp() });
    list.resolve(item.id);
    expect(events.filter(({ type }) => type === 'attention_resolved')).toEqual([
      { type: 'attention_resolved', attentionItemId: item.id, openCount: 0 },
    ]);
    expect(list.list({ resolved: true }).items.map(({ id }) => id)).toEqual([item.id]);
    expect(list.resolve(randomUUID() as typeof item.id)).toBeUndefined();
  });

  it('lists open and resolved items with filters, sorting and pages', () => {
    const { list } = setUp();
    const a = list.raise({ titleId, kind: 'failed_check', message: 'A', offers: [] });
    const b = list.raise({ kind: 'vpn_check_failed', message: 'B', offers: [] });
    const c = list.raise({ titleId, kind: 'approval_required', message: 'C', offers: [] });
    list.resolve(a.id);
    const ids = (page: { items: { id: string }[] }) => page.items.map(({ id }) => id);
    expect(ids(list.list())).toEqual([c.id, b.id, a.id]);
    expect(ids(list.list({ sort: 'createdAt' }))).toEqual([a.id, b.id, c.id]);
    expect(list.list({ resolved: false })).toMatchObject({ total: 2 });
    expect(ids(list.list({ kind: ['vpn_check_failed'] }))).toEqual([b.id]);
    expect(list.list({ page: 2, pageSize: 2 })).toMatchObject({ total: 3, items: [{ id: a.id }] });
    expect(list.list().items[0]).toMatchObject({ titleName: 'Heat', releases: [] });
  });
});
