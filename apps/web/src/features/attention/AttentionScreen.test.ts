import { problemTypes, type ServerEvent } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import {
  aiUnreachable,
  entry,
  failedCheck,
  lowConfidence,
  mediaFolderMissing,
  nothingMeets,
  releaseId,
  vpnFailed,
} from './fixtures';

let send: (event: ServerEvent) => void;
let unmount: () => void;
const items = [aiUnreachable, nothingMeets, lowConfidence, failedCheck, vpnFailed];

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return () => undefined;
  });
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items, total: items.length });
});
afterEach(() => {
  unmount();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const open = async () => {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/attention');
  const wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  return wrapper;
};

const card = (id: string) => document.querySelector<HTMLElement>(`[data-attention="${id}"]`);
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-attention]')];
const button = (within: Element | null, name: string) => {
  const found = [...(within?.querySelectorAll('button') ?? [])].find(
    (element) => element.textContent.trim() === name || element.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`no button ${name}`);
  return found;
};
const click = async (within: Element | null, name: string) => {
  button(within, name).click();
  await flushPromises();
};

it('shows one card per item, each with the actions its kind allows', async () => {
  await open();
  expect(cards()).toHaveLength(5);
  const low = card(lowConfidence.id);
  expect(low?.querySelector('[data-testid="kind"]')?.textContent.trim()).toBe(
    'Not sure of the language',
  );
  expect(
    [...(low?.querySelectorAll('[data-action]') ?? [])].map((one) => one.textContent.trim()),
  ).toEqual(['Grab this release', 'Search again', 'Wait for a match', 'Dismiss']);
  // The low-confidence release's own badge, which opens why.
  expect(low?.querySelector('[data-testid="language-badge"]')?.getAttribute('data-kind')).toBe(
    'unsure',
  );
  expect(card(vpnFailed.id)?.querySelector('[data-testid="heading"]')?.textContent.trim()).toBe(
    'The VPN check failed',
  );
});

it('shows the two nearest offers side by side, with the AI model’s comparison', async () => {
  await open();
  const flow = card(nothingMeets.id);
  const offers = [...(flow?.querySelectorAll('[data-offer]') ?? [])];
  expect(
    offers.map((one) => one.querySelector('[data-testid="quality"]')?.textContent.trim()),
  ).toEqual(['WEB-DL 2160p', 'Remux 1080p']);
  expect(offers[0]?.querySelector('[data-testid="over"]')?.textContent.trim()).toBe('3.5 GB over');
  expect(flow?.querySelector('[data-testid="message"]')?.textContent.trim()).toBe(
    'None of the 9 releases found meets the requirements. The nearest are offered.',
  );
  expect(flow?.querySelector('[data-testid="comparison"]')?.textContent).toContain(
    'The Remux looks nearly as good.',
  );
});

it('grabs the release picked from the shortlist, and the item goes', async () => {
  const act = vi.spyOn(api.attention, 'act').mockResolvedValue({
    ...aiUnreachable,
    resolved: true,
    resolvedAt: '2026-12-20T12:00:00.000Z',
  });
  await open();
  const frieren = card(aiUnreachable.id);
  expect(frieren?.querySelectorAll('[data-offer]')).toHaveLength(10);
  await click(frieren, 'Grab [Group3] Frieren - 06 [1080p]');
  expect(act).toHaveBeenCalledWith({
    params: { attentionItemId: aiUnreachable.id },
    body: { action: 'grab', releaseId: releaseId(13) },
  });
  expect(card(aiUnreachable.id)).toBeNull();
  expect(document.querySelector('[data-testid="announcement"]')?.textContent.trim()).toBe(
    'Grabbed a release for Frieren',
  );
});

it('keeps the item and says why when an action fails', async () => {
  vi.spyOn(api.attention, 'act').mockRejectedValue(
    new ApiError({
      status: 409,
      title: 'The download is no longer in qBittorrent',
      type: 'about:blank',
    }),
  );
  await open();
  const check = card(failedCheck.id);
  await click(check, 'Keep anyway');
  expect(card(failedCheck.id)).not.toBeNull();
  expect(check?.querySelector('[role="alert"]')?.textContent.trim()).toBe(
    "It couldn't be done: The download is no longer in qBittorrent",
  );
  expect(button(check, 'Search again').disabled).toBe(false);
});

it('drops an item already resolved elsewhere instead of showing an error', async () => {
  vi.spyOn(api.attention, 'act').mockRejectedValue(
    new ApiError({ status: 409, title: 'Resolved', type: problemTypes.alreadyResolved }),
  );
  await open();
  await click(card(vpnFailed.id), 'Dismiss');
  expect(card(vpnFailed.id)).toBeNull();
});

it('waits on one action at a time', async () => {
  let finish: () => void = () => undefined;
  vi.spyOn(api.attention, 'act').mockReturnValue(
    new Promise((resolve) => {
      finish = () => {
        resolve({ ...lowConfidence, resolved: true, resolvedAt: '2026-12-20T12:00:00.000Z' });
      };
    }),
  );
  await open();
  const low = card(lowConfidence.id);
  await click(low, 'Search again');
  expect(button(low, 'Dismiss').disabled).toBe(true);
  expect(low?.getAttribute('aria-busy')).toBe('true');
  finish();
  await flushPromises();
  expect(card(lowConfidence.id)).toBeNull();
});

it('follows the events: new and refreshed items, and ones resolved elsewhere', async () => {
  await open();
  const newer = entry(30, 'approval_required', { createdAt: '2026-12-21T00:00:00.000Z' });
  send({ type: 'attention_added', item: newer, openCount: 6 });
  await flushPromises();
  expect(cards()[0]?.dataset['attention']).toBe(newer.id);

  send({
    type: 'attention_added',
    item: { ...lowConfidence, message: 'Asked again' },
    openCount: 6,
  });
  await flushPromises();
  expect(cards()).toHaveLength(6);
  expect(card(lowConfidence.id)?.querySelector('[data-testid="message"]')?.textContent.trim()).toBe(
    'Asked again',
  );

  send({ type: 'attention_resolved', attentionItemId: nothingMeets.id, openCount: 5 });
  await flushPromises();
  expect(card(nothingMeets.id)).toBeNull();
});

it('says when nothing needs a choice', async () => {
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items: [], total: 0 });
  await open();
  expect(document.body.textContent).toContain('Nothing needs you');
});

it('links a missing library folder to the media folder settings', async () => {
  vi.mocked(api.attention.list).mockResolvedValue({ items: [mediaFolderMissing], total: 1 });
  await open();
  const missing = card(mediaFolderMissing.id);
  expect(missing?.querySelector('[data-testid="heading"]')?.textContent.trim()).toBe(
    'A library folder is missing',
  );
  const link = missing?.querySelector<HTMLAnchorElement>('a[data-action="settings"]');
  expect(link?.textContent.trim()).toBe('Choose folders');
  expect(link?.getAttribute('href')).toBe('/settings/media-folders');
  expect(button(missing, 'Dismiss')).toBeDefined();
});
