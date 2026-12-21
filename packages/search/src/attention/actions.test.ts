import { randomUUID } from 'node:crypto';
import type {
  AttentionItem,
  AttentionItemId,
  ReleaseId,
  ServerEvent,
  ShortlistEntry,
  ShortlistId,
  TitleId,
} from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { AttentionActions } from './actions.js';
import type { AttentionResponder } from './actions.js';
import { AttentionList } from './list.js';
import type { NewAttention } from './list.js';
import { MemoryAttentionStore } from './testing.js';

const titleId = randomUUID() as TitleId;
const releaseA = randomUUID() as ReleaseId;
const releaseB = randomUUID() as ReleaseId;
const shortlistId = randomUUID() as ShortlistId;

const entry = (releaseId: ReleaseId): ShortlistEntry => ({
  releaseId,
  score: 50,
  reasons: [],
  meetsRequirements: false,
});

/** Records what each action asked for. */
class FakeResponder implements AttentionResponder {
  readonly calls: [string, ...unknown[]][] = [];
  grabFails?: Error;
  vpnOk = true;
  hasGrab = true;
  /** Whether the item was still open when the search started. */
  openAtSearch?: boolean;

  constructor(private readonly store: MemoryAttentionStore) {}

  grab(id: TitleId, releaseId: ReleaseId, options: { reason: string; shortlistId?: ShortlistId }) {
    this.calls.push(['grab', id, releaseId, options.reason, options.shortlistId]);
    return this.grabFails ? Promise.reject(this.grabFails) : Promise.resolve({});
  }
  searchAgain(id: TitleId) {
    this.openAtSearch = this.store.countOpen() > 0;
    this.calls.push(['searchAgain', id]);
  }
  blocklist(id: TitleId, releaseId: ReleaseId, note: string) {
    this.calls.push(['blocklist', id, releaseId, note]);
  }
  waitForMatch(id: TitleId) {
    this.calls.push(['waitForMatch', id]);
  }
  failGrab(id: TitleId, releaseId: ReleaseId, reason: string) {
    this.calls.push(['failGrab', id, releaseId, reason]);
    return Promise.resolve(this.hasGrab);
  }
  recheckVpn() {
    this.calls.push(['recheckVpn']);
    return Promise.resolve(this.vpnOk ? { ok: true } : { ok: false, message: 'wg0 is down' });
  }
}

const setUp = () => {
  const store = new MemoryAttentionStore();
  const events: ServerEvent[] = [];
  const list = new AttentionList({ store, events: { publish: (event) => events.push(event) } });
  const responder = new FakeResponder(store);
  const actions = new AttentionActions({ list, responder });
  const add = (input: Partial<NewAttention> & Pick<NewAttention, 'kind'>): AttentionItem =>
    list.raise({ titleId, message: 'Needs a choice', offers: [], ...input });
  return { store, events, list, responder, actions, add };
};

describe('AttentionActions', () => {
  it('grabs an offered release as the user, then resolves the item', async () => {
    const { actions, add, responder, events } = setUp();
    const item = add({
      kind: 'nothing_meets_requirements',
      shortlistId,
      offers: [entry(releaseA), entry(releaseB)],
    });
    const done = await actions.act(item.id, { action: 'grab', releaseId: releaseB });
    expect(done).toMatchObject({ id: item.id, resolved: true });
    expect(responder.calls).toEqual([
      [
        'grab',
        titleId,
        releaseB,
        'Chosen in Needs attention, from a nothing meets requirements item',
        shortlistId,
      ],
    ]);
    expect(events.at(-1)).toEqual({
      type: 'attention_resolved',
      attentionItemId: item.id,
      openCount: 0,
    });
  });

  it("grabs the item's own release, but no other", async () => {
    const { actions, add } = setUp();
    const item = add({ kind: 'low_confidence', confidence: 0.5, releaseId: releaseA });
    await expect(
      actions.act(item.id, { action: 'grab', releaseId: releaseB }),
    ).rejects.toMatchObject({ kind: 'not_found' });
    await expect(
      actions.act(item.id, { action: 'grab', releaseId: releaseA }),
    ).resolves.toMatchObject({ resolved: true });
  });

  it('leaves the item open when the grab fails', async () => {
    const { actions, add, responder, store } = setUp();
    const item = add({ kind: 'approval_required', offers: [entry(releaseA)] });
    responder.grabFails = Object.assign(new Error('wg0 is down'), { kind: 'vpn' });
    await expect(
      actions.act(item.id, { action: 'grab', releaseId: releaseA }),
    ).rejects.toMatchObject({ kind: 'vpn' });
    expect(store.get(item.id)?.resolved).toBe(false);
  });

  it('refuses unknown, resolved and running items, and actions the kind does not allow', async () => {
    const { actions, add, list } = setUp();
    await expect(
      actions.act(randomUUID() as AttentionItemId, { action: 'dismiss' }),
    ).rejects.toMatchObject({ kind: 'not_found' });
    const failed = add({ kind: 'failed_check', releaseId: releaseA });
    await expect(
      actions.act(failed.id, { action: 'grab', releaseId: releaseA }),
    ).rejects.toMatchObject({ kind: 'not_allowed' });
    list.resolve(failed.id);
    await expect(actions.act(failed.id, { action: 'dismiss' })).rejects.toMatchObject({
      kind: 'resolved',
    });

    const slow = add({ kind: 'approval_required', offers: [entry(releaseA)] });
    let finish: () => void = () => undefined;
    actions.handle('approval_required', 'dismiss', () => new Promise<void>((r) => (finish = r)));
    const first = actions.act(slow.id, { action: 'dismiss' });
    await expect(actions.act(slow.id, { action: 'dismiss' })).rejects.toMatchObject({
      kind: 'busy',
    });
    finish();
    await expect(first).resolves.toMatchObject({ resolved: true });
  });

  it('searches again after resolving, so a new question can be raised', async () => {
    const { actions, add, responder } = setUp();
    const item = add({ kind: 'ai_unreachable', offers: [entry(releaseA)] });
    await actions.act(item.id, { action: 'search_again' });
    expect(responder.calls).toEqual([['searchAgain', titleId]]);
    expect(responder.openAtSearch).toBe(false);
  });

  it('blocklists a release the user turned down before searching again', async () => {
    const { actions, add, responder } = setUp();
    const item = add({ kind: 'low_confidence', confidence: 0.4, releaseId: releaseA });
    await actions.act(item.id, { action: 'search_again' });
    expect(responder.calls).toEqual([
      ['blocklist', titleId, releaseA, 'Turned down in Needs attention: Needs a choice'],
      ['searchAgain', titleId],
    ]);
  });

  it("fails a failed check's grab, which searches again itself", async () => {
    const { actions, add, responder } = setUp();
    const item = add({ kind: 'failed_check', releaseId: releaseA, message: 'Japanese audio' });
    await actions.act(item.id, { action: 'search_again' });
    expect(responder.calls).toEqual([['failGrab', titleId, releaseA, 'Japanese audio']]);
  });

  it('blocklists and searches for a failed check with no grab', async () => {
    const { actions, add, responder } = setUp();
    responder.hasGrab = false;
    const item = add({ kind: 'failed_check', releaseId: releaseA, message: 'Japanese audio' });
    await actions.act(item.id, { action: 'search_again' });
    expect(responder.calls).toEqual([
      ['failGrab', titleId, releaseA, 'Japanese audio'],
      ['blocklist', titleId, releaseA, 'Japanese audio'],
      ['searchAgain', titleId],
    ]);
  });

  it('keeps a failed check anyway, and dismisses, by resolving alone', async () => {
    const { actions, add, responder } = setUp();
    const kept = add({ kind: 'failed_check', releaseId: releaseA });
    await expect(actions.act(kept.id, { action: 'keep_anyway' })).resolves.toMatchObject({
      resolved: true,
    });
    const dismissed = add({ kind: 'nothing_meets_requirements' });
    await expect(actions.act(dismissed.id, { action: 'dismiss' })).resolves.toMatchObject({
      resolved: true,
    });
    expect(responder.calls).toEqual([]);
  });

  it('turns on wait for a match', async () => {
    const { actions, add, responder } = setUp();
    const item = add({ kind: 'nothing_meets_requirements' });
    await actions.act(item.id, { action: 'wait_for_match' });
    expect(responder.calls).toEqual([['waitForMatch', titleId]]);
  });

  it('checks the VPN again for the server VPN item, and stays open while it fails', async () => {
    const { actions, list, responder, store } = setUp();
    const item = list.raise({ kind: 'vpn_check_failed', message: 'wg0 is down', offers: [] });
    responder.vpnOk = false;
    await expect(actions.act(item.id, { action: 'search_again' })).rejects.toMatchObject({
      kind: 'vpn',
      message: 'wg0 is down',
    });
    expect(store.get(item.id)?.resolved).toBe(false);
    responder.vpnOk = true;
    await expect(actions.act(item.id, { action: 'search_again' })).resolves.toMatchObject({
      resolved: true,
    });
  });

  it('lets a kind replace what an action does', async () => {
    const { actions, add, responder } = setUp();
    const seen: string[] = [];
    actions.handle('failed_check', 'keep_anyway', ({ item }) => {
      seen.push(item.message);
    });
    const item = add({ kind: 'failed_check', message: 'Keep me' });
    await expect(actions.act(item.id, { action: 'keep_anyway' })).resolves.toMatchObject({
      resolved: true,
    });
    expect(seen).toEqual(['Keep me']);
    expect(responder.calls).toEqual([]);
  });
});
