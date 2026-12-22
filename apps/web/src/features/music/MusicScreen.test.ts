import { flushPromises } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { useTestApp, waitFor } from '../../../mock/test-app';

const { open: openApp } = useTestApp();

type Wrapper = Awaited<ReturnType<typeof openApp>>['wrapper'];
const itemsOf = (wrapper: Wrapper, list: string) =>
  wrapper.findAll(`[aria-label="${list}"] > li`).map((item) => item.text());

it('lists artists with their albums counted, and albums by title', async () => {
  const { wrapper, router } = await openApp('/music');
  const artists = await waitFor(() => {
    const found = itemsOf(wrapper, 'Artists');
    return found.length > 0 ? found : undefined;
  });
  expect(artists).toHaveLength(2);
  expect(artists[0]).toContain('Mira Okafor');
  expect(artists[1]).toContain('The Paper Lanterns');
  expect(artists[1]).toContain('2 albums · 1 downloaded');

  await wrapper.get('[role="group"][aria-label="Show"] button:nth-child(2)').trigger('click');
  await flushPromises();
  expect(router.currentRoute.value.query).toEqual({ view: 'albums' });
  const albums = await waitFor(() => {
    const found = itemsOf(wrapper, 'Albums');
    return found.length > 0 ? found : undefined;
  });
  expect(albums.map((text) => text.split(',')[0])).toEqual([
    expect.stringContaining('Harbour Lights'),
    expect.stringContaining('Static Bloom'),
    expect.stringContaining('Sundial'),
  ]);

  await wrapper.get('[role="searchbox"]').setValue('bloom');
  expect(itemsOf(wrapper, 'Albums')).toHaveLength(1);
});

it("shows an artist's albums, and changes what is added for them", async () => {
  const { wrapper, router } = await openApp('/music');
  await waitFor(() => itemsOf(wrapper, 'Artists').length > 0);
  await router.push(
    wrapper.findAll('[aria-label="Artists"] a')[1]?.attributes('href') ?? '/nowhere',
  );
  await waitFor(() => wrapper.find('#artist-name').exists());
  expect(wrapper.get('#artist-name').text()).toBe('The Paper Lanterns');
  expect(wrapper.text()).toContain('Group · GB · 2009–');
  expect(itemsOf(wrapper, 'Albums')).toHaveLength(2);

  const singles = wrapper
    .findAll('[aria-labelledby="artist-types"] button')
    .find((button) => button.text() === 'Singles');
  await singles?.trigger('click');
  await waitFor(() => singles?.attributes('data-state') === 'on');
});

it("shows an album's tracks with their lengths, and what is downloaded", async () => {
  const { wrapper } = await openApp('/music?view=albums');
  await waitFor(() => itemsOf(wrapper, 'Albums').length > 0);
  const link = wrapper
    .findAll('[aria-label="Albums"] a')
    .find((one) => one.text().includes('Static Bloom'));
  await link?.trigger('click');
  await waitFor(() => wrapper.find('#album-name').exists());
  await waitFor(() => wrapper.text().includes('The Paper Lanterns'));

  const tracks = await waitFor(() => {
    const found = itemsOf(wrapper, 'Tracks');
    return found.length > 0 ? found : undefined;
  });
  expect(tracks).toHaveLength(6);
  expect(tracks[0]).toMatch(/1\s*Overture in Grey\s*\d:\d\d\s*Downloaded/);
  expect(tracks[5]).toContain('Wanted');
  expect(wrapper.text()).toContain('6 tracks');
  expect(wrapper.text()).toContain('2 files');
  // Back goes to the artist, and the search opens for the whole album.
  expect(wrapper.find('a[href^="/music/artists/"]').exists()).toBe(true);
  expect(wrapper.find('a[href^="/search?titleId="]').exists()).toBe(true);
});

it("opens an album's own screen from the library's address", async () => {
  const { wrapper, router } = await openApp('/music?view=albums');
  await waitFor(() => itemsOf(wrapper, 'Albums').length > 0);
  const href = wrapper.get('[aria-label="Albums"] a').attributes('href') ?? '';
  const titleId = href.split('/').pop() ?? '';
  await router.push(`/library/${titleId}`);
  await waitFor(() => router.currentRoute.value.path === `/music/albums/${titleId}`);
});
