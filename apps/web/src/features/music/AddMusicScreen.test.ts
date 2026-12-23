import { DOMWrapper } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { useTestApp, waitFor } from '../../../mock/test-app';

const { open } = useTestApp();

const formInSheet = () => waitFor(() => document.querySelector('[role="dialog"] form'));
const selectIn = (form: Element, id: string) =>
  waitFor(() => {
    const select = form.querySelector<HTMLSelectElement>(id);
    return select && select.value !== '' ? select : undefined;
  });

it('looks up an artist at MusicBrainz and adds them with only music profiles', async () => {
  const add = vi.spyOn(api.music, 'addArtist');
  const { wrapper, router } = await open('/music/add?q=velvet');
  await waitFor(() => wrapper.find('[aria-label="Artists found"] li').exists());
  expect(wrapper.get('[aria-label="Artists found"]').text()).toContain('dream pop duo');
  await wrapper.get('[aria-label="Add Velvet Orchard"]').trigger('click');

  const form = await formInSheet();
  const quality = await selectIn(form, '#add-quality');
  expect([...quality.options].map((option) => option.text.trim())).toEqual([
    'Music Any',
    'Music Lossless',
  ]);
  expect(form.querySelector<HTMLSelectElement>('#add-folder')?.value).toBe('/media/music');
  const which = form.querySelector<HTMLSelectElement>('#add-which');
  if (which) await new DOMWrapper(which).setValue('future');
  form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();

  await waitFor(() => router.currentRoute.value.path.startsWith('/music/artists/'));
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({
      musicbrainzId: '7c1d2e3f-0000-4000-8000-000000000003',
      albumTypes: ['album', 'ep'],
      monitorAlbums: 'future',
      rootFolder: '/media/music',
    }) as unknown,
  });
  await waitFor(() => wrapper.find('#artist-name').text() === 'Velvet Orchard');
});

it('adds one album, and marks those already in the library', async () => {
  const add = vi.spyOn(api.library, 'add');
  const { wrapper, router } = await open('/music/add?kind=album&q=o');
  const names = await waitFor(() => {
    const found = wrapper.findAll('[aria-label="Albums found"] li').map((item) => item.text());
    return found.length > 0 ? found : undefined;
  });
  // Only music: no films, series or games.
  expect(names.some((name) => name.includes('Copper Comet'))).toBe(false);
  expect(names.find((name) => name.includes('Harbour Lights'))).toContain('In library');

  await wrapper.get('[aria-label="Add Paper Moons"]').trigger('click');
  const form = await formInSheet();
  await selectIn(form, '#add-quality');
  expect(form.querySelector('#add-which')).toBeNull();
  form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();

  await waitFor(() => router.currentRoute.value.path.startsWith('/music/albums/'));
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({
      mediaType: 'music',
      externalIds: { musicbrainz: '5b0f8a52-31c1-4d1e-9f57-0c1a2b3c4d11' },
    }) as unknown,
  });
  await waitFor(() => wrapper.find('#album-name').text() === 'Paper Moons');
});

it('finds a track, and adds an album it is on', async () => {
  const add = vi.spyOn(api.library, 'add');
  const { wrapper, router } = await open('/music/add?kind=track&q=paper');
  const found = await waitFor(() => {
    const list = wrapper.findAll('[aria-label="Tracks found"] > li');
    return list.length > 0 ? list : undefined;
  });
  expect(found).toHaveLength(2);
  expect(found[0]?.text()).toContain('The Paper Lanterns · 3:34');
  // Harbour Lights is in the library already.
  expect(found[0]?.find('a[href^="/music/albums/"]').text()).toContain('In library');

  const albums = () => wrapper.findAll('[aria-label="Albums with Paper Moons"] li');
  expect(albums()).toHaveLength(3);
  const more = found[1]?.findAll('button').find((button) => button.text() === 'Show 2 more');
  await more?.trigger('click');
  expect(albums()).toHaveLength(5);

  await wrapper.get('[aria-label="Add Paper Moons (Album · 2021)"]').trigger('click');
  const form = await formInSheet();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'not only “Paper Moons”',
  );
  await selectIn(form, '#add-quality');
  form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await waitFor(() => router.currentRoute.value.path.startsWith('/music/albums/'));
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({
      mediaType: 'music',
      externalIds: { musicbrainz: '5b0f8a52-31c1-4d1e-9f57-0c1a2b3c4d11' },
    }) as unknown,
  });
});
