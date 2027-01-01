import type { ServerEvent } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { episodeId, makeSearch, searchId, title, titleId } from './fixtures';

let send: (event: ServerEvent) => void;
let unmount: () => void;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return () => undefined;
  });
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(api.library, 'get').mockResolvedValue(title());
});
afterEach(() => {
  unmount();
  document.body.innerHTML = '';
});

const open = async (path: string) => {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  const wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  return { wrapper, router };
};

const releaseCard = (name: string) => {
  const card = [...document.querySelectorAll('[data-release]')].find((element) =>
    element.textContent.includes(name),
  );
  if (!card) throw new Error(`no card for ${name}`);
  return card as HTMLElement;
};

const grabButton = (name: string) => {
  const button = [...document.querySelectorAll('button')].find(
    (element) => element.getAttribute('aria-label') === `Grab ${name}`,
  );
  if (!button) throw new Error(`no grab button for ${name}`);
  return button;
};

const dialog = () => document.querySelector('[role="alertdialog"]');

const clickText = async (text: string) => {
  const button = [...document.querySelectorAll('button')].find((element) =>
    element.textContent.trim().startsWith(text),
  );
  if (!button) throw new Error(`no button ${text}`);
  button.click();
  await flushPromises();
};

it('starts a search for the episode in the address, under the title', async () => {
  const start = vi.spyOn(api.search, 'start').mockResolvedValue(makeSearch());
  await open(`/search?titleId=${titleId}&episodeId=${episodeId}`);
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ body: { titleId, episodeId } }));
  expect(document.querySelector('h2')?.textContent).toBe('Frieren');
  expect(document.body.textContent).toContain('2023 · S01E06 · A Real Hero');
  const back = document.querySelector(`a[href="/library/${titleId}"]`);
  expect(back?.textContent).toContain('Back to Frieren');
  expect(document.querySelector('img')?.getAttribute('src')).toBe('/api/images/frieren');
});

it('shows the shortlist first, with the facts of each release', async () => {
  vi.spyOn(api.search, 'start').mockResolvedValue(makeSearch());
  await open(`/search?titleId=${titleId}`);
  const cards = [...document.querySelectorAll('[data-release]')];
  expect(cards).toHaveLength(2);
  const top = releaseCard('[Judas]');
  expect(top.textContent).toContain("V2's pick");
  expect(top.textContent).toContain('92');
  expect(top.textContent).toContain('900 MB of 4 GB');
  expect(top.textContent).toContain('412');
  expect(top.textContent).toContain('Nyaa');
  expect(top.textContent).toContain('Judas');
  expect(top.textContent).toContain('5 h');
  expect(top.textContent).toContain('Language');
});

it('keeps rejected releases in closed groups until one is opened', async () => {
  vi.spyOn(api.search, 'start').mockResolvedValue(makeSearch());
  await open(`/search?titleId=${titleId}`);
  expect(document.body.textContent).toContain('Too big');
  expect(document.body.textContent).not.toContain('Frieren.S01E06.2160p');
  await clickText('Too big');
  const card = releaseCard('Frieren.S01E06.2160p');
  expect(card.textContent).toContain('Bigger than 4 GB');
  expect(card.textContent).toContain('23.5 GB over 4 GB limit');
  expect(document.body.textContent).not.toContain('[SubsPlease]');
});

it('shows each failed indexer in a banner', async () => {
  vi.spyOn(api.search, 'start').mockResolvedValue(makeSearch());
  await open(`/search?titleId=${titleId}`);
  const banner = document.querySelector('[role="alert"]');
  expect(banner?.textContent).toContain('An indexer failed');
  expect(banner?.textContent).toContain('RuTor: Cloudflare challenge');
});

it('follows the search as indexers answer', async () => {
  const running = makeSearch({ status: 'running', entries: [], rejected: [], releases: [] });
  vi.spyOn(api.search, 'start').mockResolvedValue({
    ...running,
    indexers: running.indexers.map((one) => ({ ...one, status: 'searching' as const })),
  });
  const get = vi.spyOn(api.search, 'get').mockResolvedValue(makeSearch());
  await open(`/search?titleId=${titleId}`);
  expect(document.body.textContent).toContain('0 of 2 indexers have answered');
  send({ type: 'search_progress', searchId: makeSearch().titleId as never });
  await flushPromises();
  expect(get).not.toHaveBeenCalled();
  send({ type: 'search_progress', searchId });
  await flushPromises();
  expect(get).toHaveBeenCalledWith(expect.objectContaining({ params: { searchId } }));
  expect(document.querySelectorAll('[data-release]')).toHaveLength(2);
});

it('asks before grabbing the top release, without calling it feedback', async () => {
  vi.spyOn(api.search, 'start').mockResolvedValue(makeSearch());
  const grab = vi.spyOn(api.search, 'grab').mockResolvedValue({} as never);
  await open(`/search?titleId=${titleId}`);
  grabButton('[Judas] Frieren - S01E06 [Dual-Audio]').click();
  await flushPromises();
  expect(dialog()?.textContent).toContain('Grab this release?');
  expect(document.querySelector('[data-testid="feedback"]')).toBeNull();
  expect(grab).not.toHaveBeenCalled();
  await clickText('Cancel');
  expect(dialog()).toBeNull();
  expect(grab).not.toHaveBeenCalled();
});

it('grabs another release through the grab route, and says it is feedback', async () => {
  vi.spyOn(api.search, 'start').mockResolvedValue(makeSearch());
  const grab = vi.spyOn(api.search, 'grab').mockResolvedValue({} as never);
  await open(`/search?titleId=${titleId}`);
  const name = '[Yameii] Frieren - S01E06 [English Dub]';
  grabButton(name).click();
  await flushPromises();
  expect(document.querySelector('[data-testid="feedback"]')?.textContent).toContain(
    "This isn't V2's pick ([Judas] Frieren - S01E06 [Dual-Audio])",
  );
  const confirm = [...(dialog()?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent.trim() === 'Grab',
  );
  confirm?.click();
  await flushPromises();
  expect(grab).toHaveBeenCalledWith({
    body: { searchId, releaseId: makeSearch().entries[1]?.releaseId },
  });
  expect(dialog()).toBeNull();
  expect(document.body.textContent).toContain('Sent to the download client');
  expect(grabButton(name).disabled).toBe(true);
  expect(grabButton(name).textContent).toContain('Grabbed');
});

it('keeps the dialog open with the reason when a grab fails', async () => {
  vi.spyOn(api.search, 'start').mockResolvedValue(makeSearch());
  vi.spyOn(api.search, 'grab').mockRejectedValue(
    new ApiError({
      type: 'about:blank',
      title: 'Bad gateway',
      status: 502,
      detail: 'qBittorrent is down',
    }),
  );
  await open(`/search?titleId=${titleId}`);
  grabButton('[Judas] Frieren - S01E06 [Dual-Audio]').click();
  await flushPromises();
  const confirm = [...(dialog()?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent.trim() === 'Grab',
  );
  confirm?.click();
  await flushPromises();
  expect(dialog()?.textContent).toContain(
    "The download client didn't take it: qBittorrent is down",
  );
});

it('lists the library to choose from when there is no title', async () => {
  const start = vi.spyOn(api.search, 'start');
  vi.spyOn(api.library, 'list').mockResolvedValue({ items: [title()], total: 1 });
  await open('/search');
  expect(start).not.toHaveBeenCalled();
  const link = document.querySelector(`a[href="/search?titleId=${titleId}"]`);
  expect(link?.textContent).toContain('Frieren');
});

it('copies a magnet link for a release in the results', async () => {
  const search = makeSearch();
  vi.spyOn(api.search, 'start').mockResolvedValue(search);
  const magnetUri = 'magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a';
  const magnet = vi.spyOn(api.search, 'magnet').mockResolvedValue({ magnetUri });
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, clipboard: { writeText } });
  await open(`/search?titleId=${titleId}`);
  const [release] = search.releases;
  if (!release) throw new Error('no release');
  releaseCard(release.releaseName)
    .querySelector<HTMLElement>('[title="Copy magnet link"]')
    ?.click();
  await flushPromises();
  expect(magnet).toHaveBeenCalledWith({ params: { releaseId: release.id } });
  expect(writeText).toHaveBeenCalledWith(magnetUri);
  vi.unstubAllGlobals();
});
