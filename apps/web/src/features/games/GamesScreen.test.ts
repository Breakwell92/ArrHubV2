import { DOMWrapper } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { session } from '@/stores/session';
import { useTestApp, waitFor } from '../../../mock/test-app';

const { open } = useTestApp();

type Wrapper = Awaited<ReturnType<typeof open>>['wrapper'];
const games = (wrapper: Wrapper) =>
  wrapper.findAll('[aria-label="Games"] > li').map((item) => item.text());
const gameId = async (wrapper: Wrapper, name: string) => {
  const link = await waitFor(() =>
    wrapper.findAll('[aria-label="Games"] a').find((one) => one.text().includes(name)),
  );
  return link.attributes('href')?.split('/').pop() ?? '';
};

it('shows covers with a badge for each platform, and filters by platform', async () => {
  const { wrapper, router } = await open('/games');
  const shown = await waitFor(() => {
    const found = games(wrapper);
    return found.length > 0 ? found : undefined;
  });
  expect(shown).toHaveLength(3);
  const starfall = shown.find((text) => text.includes('Starfall Drift'));
  expect(starfall).toContain('PC, Downloaded');
  expect(starfall).toContain('Switch, Wanted');
  expect(starfall).toContain('Starfall Drift, Wanted');
  expect(shown.find((text) => text.includes('Moss & Rivet'))).toContain('SNES, Downloaded');

  await router.replace({ query: { platform: 'switch' } });
  await waitFor(() => games(wrapper).length === 1);
  expect(games(wrapper)[0]).toContain('Starfall Drift');
});

it('changes the platforms a game is wanted on from its page', async () => {
  const set = vi.spyOn(api.games, 'setPlatforms');
  const { wrapper, router } = await open('/games');
  await router.push(`/games/${await gameId(wrapper, 'Lantern Keep')}`);
  await waitFor(() => wrapper.find('#game-name').text() === 'Lantern Keep');
  expect(wrapper.get('[aria-label="Platforms"]').text()).toContain('PlayStation 5');

  await wrapper.get('#game-add-platform').setValue('windows');
  wrapper.get('#game-add-platform').element.closest('form')?.requestSubmit();
  await waitFor(() => wrapper.get('[aria-label="Platforms"]').text().includes('Windows'));
  expect(set).toHaveBeenLastCalledWith({
    params: { titleId: expect.any(String) as unknown },
    body: {
      platforms: [
        { platform: 'ps5', monitored: true },
        { platform: 'windows', monitored: true },
      ],
    },
  });

  await wrapper.get('[aria-label="Stop wanting it on PlayStation 5"]').trigger('click');
  await waitFor(() => !wrapper.get('[aria-label="Platforms"]').text().includes('PlayStation 5'));
});

it('asks which platform to search for first, then shows only its releases', async () => {
  const start = vi.spyOn(api.search, 'start');
  const { wrapper, router } = await open('/games');
  const titleId = await gameId(wrapper, 'Starfall Drift');
  await router.push(`/search?titleId=${titleId}`);
  // The library's search sends a game to its own, which asks for the platform.
  await waitFor(() => router.currentRoute.value.path === `/games/${titleId}/search`);
  await waitFor(() => wrapper.text().includes('Which platform should it look for?'));
  expect(start).not.toHaveBeenCalled();
  const choices = wrapper.findAll('[aria-labelledby="platform-heading"] button');
  // The wanted one first.
  expect(choices.map((choice) => choice.text())).toEqual([
    'Nintendo SwitchWanted',
    'WindowsDownloaded',
  ]);

  await choices[0]?.trigger('click');
  await waitFor(() => router.currentRoute.value.query['platform'] === 'switch');
  await waitFor(() => start.mock.calls.length > 0);
  expect(start).toHaveBeenCalledWith(
    expect.objectContaining({ body: { titleId, platform: 'switch' } }),
  );
  // Results come in as server events, which these tests leave out: the mock's own tests cover
  // which releases a platform's search finds. Here the screen names its title and platform.
  expect(wrapper.text()).toContain('Starfall Drift');
  expect(wrapper.text()).toContain('2023 · Nintendo Switch');
});

it('adds a game only once a platform is chosen', async () => {
  const add = vi.spyOn(api.library, 'add');
  const { wrapper, router } = await open('/games/add?q=comet');
  await waitFor(() => wrapper.find('[aria-label="Add Copper Comet"]').exists());
  await wrapper.get('[aria-label="Add Copper Comet"]').trigger('click');
  const form = await waitFor(() => document.querySelector('[role="dialog"] form'));
  await waitFor(
    () => form.querySelector<HTMLSelectElement>('#add-folder')?.value === '/media/games',
  );
  const submit = () => form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  submit();
  await waitFor(() => form.textContent.includes('Choose at least one platform.'));
  expect(add).not.toHaveBeenCalled();

  const ps5 = [...form.querySelectorAll('button')].find(
    (one) => one.textContent === 'PlayStation 5',
  );
  if (ps5) await new DOMWrapper(ps5).trigger('click');
  submit();
  await waitFor(() => /^\/games\/[\da-f-]{36}$/.test(router.currentRoute.value.path));
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({
      mediaType: 'game',
      platforms: ['ps5'],
      rootFolder: '/media/games',
    }) as unknown,
  });
  await waitFor(() => wrapper.find('#game-name').text() === 'Copper Comet');
});

it('saves a game to this device, for a platform it has files for', async () => {
  const saved: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
  const create = vi.spyOn(api.files, 'createGameDownload');
  const { wrapper, router } = await open('/games');
  const titleId = await gameId(wrapper, 'Starfall Drift');
  const without = await gameId(wrapper, 'Lantern Keep');
  await router.push(`/games/${titleId}`);
  const download = () => wrapper.findAll('button').find((one) => one.text() === 'Download');
  await (await waitFor(download)).trigger('click');
  await waitFor(() => saved.length === 1);
  expect(create).toHaveBeenCalledWith({ params: { titleId, platform: 'windows' } });
  await wrapper.get('[aria-label="Download Starfall Drift.iso"]').trigger('click');
  await waitFor(() => saved.length === 2);
  expect(saved).toEqual(['Starfall Drift.iso', 'Starfall Drift.iso']);

  await router.push(`/games/${without}`);
  await waitFor(() => wrapper.find('#game-name').text() === 'Lantern Keep');
  expect(download()).toBeUndefined();
});

it('offers no download to someone who may not download', async () => {
  const { wrapper, router } = await open('/games');
  const titleId = await gameId(wrapper, 'Starfall Drift');
  const before = session.value;
  session.value = { role: 'member', canDownload: false };
  try {
    await router.push(`/games/${titleId}`);
    await waitFor(() => wrapper.find('[aria-label="Files"]').exists());
    expect(wrapper.findAll('button').some((one) => one.text() === 'Download')).toBe(false);
    expect(wrapper.find('[aria-label^="Download "]').exists()).toBe(false);
  } finally {
    session.value = before;
  }
});

it('warns about malware where an Android game is searched for or saved', async () => {
  const warned = () => wrapper.text().includes('Check Android games before you install them');
  const { wrapper, router } = await open('/games');
  const titleId = await gameId(wrapper, 'Starfall Drift');
  await router.push(`/games/${titleId}/search?platform=switch`);
  await waitFor(() => wrapper.text().includes('2023 · Nintendo Switch'));
  expect(warned()).toBe(false);
  await router.replace({ query: { platform: 'android' } });
  await waitFor(warned);

  const detail = await api.library.get({ params: { titleId } });
  vi.spyOn(api.library, 'get').mockResolvedValue({
    ...detail,
    platforms: [{ platform: 'android', monitored: true, status: 'downloaded' }],
  });
  await router.push(`/games/${titleId}`);
  await waitFor(() => wrapper.find('[aria-label="Platforms"]').exists());
  expect(warned()).toBe(true);
});
