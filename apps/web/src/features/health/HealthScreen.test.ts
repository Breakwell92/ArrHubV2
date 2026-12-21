import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

/** Answers the app's API from the contract's mock server in each test, with fresh data. */
const server = setupServer();
let mock: MockApi | undefined;
let unmount: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
  mock = createMockApi({ tickMs: 0 });
  server.listen({ onUnhandledFrame: 'error' });
  server.resetHandlers(...mock.handlers);
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  mock?.stop();
  server.close();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const openHealth = async () => {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/health');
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

/** Waits until `check` gives something, for answers that take a few turns. */
const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const dialogButton = (name: string) =>
  [...(dialog()?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent.includes(name),
  );

it('shows each indexer with its success rate, response time and last error', async () => {
  const wrapper = await openHealth();
  await waitFor(() => wrapper.find('[data-indexer="RuTor"]').exists());
  expect(wrapper.get('[data-testid="indexer-summary"]').text()).toBe(
    '4 of 6 healthy, 1 failing, since ArrHub started.',
  );
  const nyaa = wrapper.get('[data-indexer="Nyaa"]');
  expect(nyaa.get('[data-testid="state"]').text()).toBe('Healthy');
  expect(nyaa.get('[data-testid="stats"]').text()).toBe('95% of 20 succeeded · 720 ms on average');
  const rutor = wrapper.get('[data-indexer="RuTor"]');
  expect(rutor.get('[data-testid="stats"]').text()).toContain('40% of 20 succeeded');
  expect(rutor.get('[data-testid="last-error"]').text()).toContain(
    'Cloudflare challenge: FlareSolverr did not answer',
  );
  // The mock's backoff ended long ago.
  expect(rutor.find('[data-testid="backoff"]').exists()).toBe(false);
  const yts = wrapper.get('[data-indexer="YTS"]');
  expect(yts.get('[data-testid="state"]').text()).toBe('Off');
  expect(yts.find('button').exists()).toBe(false);
  expect(wrapper.get('[data-indexer="My Torznab"] [data-testid="stats"]').text()).toBe(
    'No searches or tests since ArrHub started',
  );
});

it('says until when a backed-off indexer is skipped', async () => {
  const { items } = await api.health.indexers();
  const until = new Date(Date.now() + 10 * 60_000).toISOString();
  vi.spyOn(api.health, 'indexers').mockResolvedValue({
    items: items.map((entry) =>
      entry.name === 'RuTor' ? { ...entry, backedOffUntil: until } : entry,
    ),
  });
  const wrapper = await openHealth();
  const rutor = await waitFor(() => wrapper.find('[data-indexer="RuTor"]'));
  expect(rutor.get('[data-testid="state"]').text()).toBe('Backed off');
  expect(rutor.get('[data-testid="backoff"]').text()).toMatch(
    /^Searches skip it until .+, after 4 failures in a row\.$/,
  );
});

it('tries an indexer again with the saved settings, and loads the list again', async () => {
  const test = vi.spyOn(api.indexers, 'test');
  const wrapper = await openHealth();
  const rutor = await waitFor(() => wrapper.find('[data-indexer="RuTor"]'));
  const indexers = vi.spyOn(api.health, 'indexers');
  await rutor.get('button[aria-label="Try again: RuTor"]').trigger('click');
  await waitFor(() => rutor.find('[data-testid="check-result"]').exists());
  expect(test).toHaveBeenCalledWith({
    params: { indexerId: expect.any(String) as string },
    body: {},
  });
  expect(rutor.get('[data-testid="check-result"]').text()).toContain('It did not work');
  expect(indexers).toHaveBeenCalled();
});

it('shows each folder against the threshold, and changes the threshold', async () => {
  const update = vi.spyOn(api.settings, 'update');
  const wrapper = await openHealth();
  await waitFor(() => wrapper.find('[data-disk="/downloads"]').exists());
  expect(wrapper.get('[data-disk="/media"]').text()).toContain('Media');
  expect(wrapper.get('[data-disk="/downloads"]').text()).toContain('Downloads');
  expect(wrapper.find('[data-disk] .text-warning').exists()).toBe(false);
  const threshold = wrapper.get('[data-testid="threshold"]');
  expect(threshold.text()).toContain('less than 20 GB free');

  await threshold.get('button').trigger('click');
  const input = threshold.get('input');
  expect(document.activeElement).toBe(input.element);
  await input.setValue('-1');
  expect(threshold.text()).toContain('Give a number of GB');
  await input.setValue('100');
  await threshold.get('form').trigger('submit');
  await waitFor(() => wrapper.find('[data-disk="/downloads"] .text-warning').exists());
  expect(update).toHaveBeenCalledWith({ body: { diskSpaceWarningGb: 100 } });
  expect(wrapper.get('[data-disk="/downloads"]').text()).toContain('Less than 100 GB free');
  expect(wrapper.find('[data-disk="/media"] .text-warning').exists()).toBe(false);
  expect(wrapper.get('[data-testid="threshold"]').text()).toContain('less than 100 GB free');
});

it('removes a seeded torrent through the queue after a confirm', async () => {
  const remove = vi.spyOn(api.queue, 'remove');
  const wrapper = await openHealth();
  await waitFor(() => wrapper.find('[data-suggestion="seeded_torrent"]').exists());
  expect(wrapper.get('[data-testid="cleanup-summary"]').text()).toContain('27.0 GB could be freed');

  await wrapper.get('[data-suggestion="seeded_torrent"] button').trigger('click');
  await waitFor(() => dialog());
  expect(remove).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain('The files already in the library stay.');
  dialogButton('Remove torrent')?.click();
  await waitFor(() => !wrapper.find('[data-suggestion="seeded_torrent"]').exists());
  expect(remove).toHaveBeenCalledWith({
    params: { downloadItemId: expect.any(String) as string },
    query: {},
  });
  expect(wrapper.get('[data-testid="announcement"]').text()).toContain('Removed the torrent');
  expect(wrapper.get('[data-testid="cleanup-summary"]').text()).toContain('9.0 GB could be freed');
});

it('says a replaced file is deleted for good, and confirms it to the server', async () => {
  const removeFile = vi.spyOn(api.health, 'removeFile');
  const wrapper = await openHealth();
  await waitFor(() => wrapper.find('[data-suggestion="superseded_file"]').exists());

  await wrapper.get('[data-suggestion="superseded_file"] button').trigger('click');
  await waitFor(() => dialog());
  expect(dialog()?.textContent).toContain('The delete is permanent');
  dialogButton('Cancel')?.click();
  await waitFor(() => !dialog());
  expect(removeFile).not.toHaveBeenCalled();

  await wrapper.get('[data-suggestion="superseded_file"] button').trigger('click');
  await waitFor(() => dialog());
  dialogButton('Delete for good')?.click();
  await waitFor(() => !wrapper.find('[data-suggestion="superseded_file"]').exists());
  expect(removeFile).toHaveBeenCalledWith({
    body: {
      path: '/media/Films/Dune Part Two (2024)/Dune Part Two (2024) 1080p.mkv',
      deletePermanently: true,
    },
  });
  expect(wrapper.get('[data-testid="announcement"]').text()).toContain('Deleted the file');
});

it('says why a removal failed and keeps the dialog open', async () => {
  vi.spyOn(api.health, 'removeFile').mockRejectedValue(new TypeError('Failed to fetch'));
  const wrapper = await openHealth();
  await waitFor(() => wrapper.find('[data-suggestion="superseded_file"]').exists());
  await wrapper.get('[data-suggestion="superseded_file"] button').trigger('click');
  await waitFor(() => dialog());
  dialogButton('Delete for good')?.click();
  const alert = await waitFor(() => dialog()?.querySelector('[role="alert"]'));
  expect(alert.textContent).toContain("The server didn't answer");
  expect(wrapper.find('[data-suggestion="superseded_file"]').exists()).toBe(true);
});
