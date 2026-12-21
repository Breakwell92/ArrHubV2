import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { arrImportApi, type ArrImportPreview } from './arr-import-api';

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
});

/** Opens a path in the whole app. */
const openApp = async (path: string) => {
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

/** Waits until `check` gives something, for answers that take a few turns. */
const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

const preview: ArrImportPreview = {
  sources: [
    { app: 'radarr', ok: true, message: 'Radarr 5.14, 2 films' },
    { app: 'sonarr', ok: true },
  ],
  titles: [
    { app: 'radarr', name: 'Dune: Part Two', year: 2024, mediaType: 'film', action: 'add' },
    {
      app: 'radarr',
      name: 'Arrival',
      year: 2016,
      mediaType: 'film',
      action: 'skip',
      reason: 'Already in the library',
    },
  ],
  indexers: [],
  qualityProfiles: [{ name: 'HD-1080p', action: 'add' }],
  mediaFolders: [{ name: '/media/films', mediaType: 'film', action: 'add' }],
  files: [],
};

const fill = async (wrapper: Awaited<ReturnType<typeof openApp>>['wrapper']) => {
  for (const app of ['radarr', 'sonarr']) {
    await wrapper
      .get(`#import-${app}-url`)
      .setValue(`http://192.168.1.10:${app === 'radarr' ? '7878' : '8989'}`);
    await wrapper.get(`#import-${app}-key`).setValue('key');
  }
};

it('does a dry run first, and imports only after showing what would come over', async () => {
  const dryRun = vi.spyOn(arrImportApi, 'dryRun').mockResolvedValue(preview);
  const zero = { titles: 0, indexers: 0, qualityProfiles: 0, mediaFolders: 0, files: 0 };
  const run = vi.spyOn(arrImportApi, 'run').mockResolvedValue({
    added: { ...zero, titles: 1, qualityProfiles: 1, mediaFolders: 1 },
    updated: zero,
    failed: [{ name: 'Arrival', action: 'skip', reason: 'No such film' }],
  });
  const { wrapper } = await openApp('/settings/import');
  expect(wrapper.text()).toContain('never changes them');
  expect(wrapper.text()).not.toContain('Import 3');
  await fill(wrapper);
  await wrapper.get('form').trigger('submit');
  await waitFor(() => wrapper.find('[data-testid="import-preview"]').exists());
  expect(dryRun).toHaveBeenCalledWith({
    connections: [
      { app: 'radarr', baseUrl: 'http://192.168.1.10:7878', apiKey: 'key' },
      { app: 'sonarr', baseUrl: 'http://192.168.1.10:8989', apiKey: 'key' },
    ],
    folderMappings: [],
    recordFiles: true,
  });
  const shown = wrapper.get('[data-testid="import-preview"]').text();
  expect(shown).toContain('Dune: Part Two (2024)');
  expect(shown).toContain('Arrival (2016): Already in the library');
  expect(run).not.toHaveBeenCalled();

  const importButton = wrapper
    .findAll('button')
    .find((button) => button.text() === 'Import 3 things');
  await importButton?.trigger('click');
  await waitFor(() => run.mock.calls.length > 0);
  await waitFor(() => wrapper.text().includes('Added 1 titles, 0 indexers'));
  expect(wrapper.get('[data-testid="import-failed"]').text()).toBe('Arrival: No such film');
});

it('forgets the dry run when an app changes', async () => {
  vi.spyOn(arrImportApi, 'dryRun').mockResolvedValue(preview);
  const { wrapper } = await openApp('/settings/import');
  await fill(wrapper);
  await wrapper.get('form').trigger('submit');
  await waitFor(() => wrapper.find('[data-testid="import-preview"]').exists());
  await wrapper.get('#import-sonarr-url').setValue('http://192.168.1.11:8989');
  await waitFor(() => !wrapper.find('[data-testid="import-preview"]').exists());
});

it('sends the folder mappings and whether to record files', async () => {
  const dryRun = vi.spyOn(arrImportApi, 'dryRun').mockResolvedValue(preview);
  const { wrapper } = await openApp('/settings/import');
  await fill(wrapper);
  const add = wrapper.findAll('button').find((button) => button.text() === 'Add a path');
  await add?.trigger('click');
  await wrapper.get('[aria-label="Path in the apps 1"]').setValue('/data/media');
  await wrapper.get('[aria-label="Path on this server 1"]').setValue(' /media ');
  await wrapper.get('#import-files').trigger('click');
  await wrapper.get('form').trigger('submit');
  await waitFor(() => dryRun.mock.calls.length > 0);
  expect(dryRun.mock.calls[0]?.[0]).toMatchObject({
    folderMappings: [{ from: '/data/media', to: '/media' }],
    recordFiles: false,
  });
});

it('reads the mock server, and shows an app it could not read', async () => {
  const { wrapper } = await openApp('/settings/import');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.text()).toContain('Give an http or https address');
  await fill(wrapper);
  await wrapper.get('#import-sonarr-key').setValue('wrong');
  await wrapper.get('form').trigger('submit');
  await waitFor(() => wrapper.find('[data-testid="import-preview"]').exists());
  const shown = wrapper.get('[data-testid="import-preview"]').text();
  expect(shown).toContain('Paddington in Peru (2024)');
  expect(shown).toContain('Sonarr:The API key was refused');
  expect(shown).toContain('Some apps could not be read');
});
