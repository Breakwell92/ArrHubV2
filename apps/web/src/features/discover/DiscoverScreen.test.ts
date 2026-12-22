import { HttpResponse, http } from 'msw';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { useTestApp, waitFor } from '../../../mock/test-app';

const { server, open } = useTestApp();

type Wrapper = Awaited<ReturnType<typeof open>>['wrapper'];

const row = (wrapper: Wrapper, name: string) => wrapper.get(`ul[aria-label="${name}"]`);
const cardNamed = (wrapper: Wrapper, rowName: string, title: string) => {
  const card = row(wrapper, rowName)
    .findAll('[data-card]')
    .find((each) => each.text().includes(title));
  if (!card) throw new Error(`No ${title} in ${rowName}`);
  return card;
};

it('shows the rows the server suggests, marking what is owned, wanted or new', async () => {
  const { wrapper } = await open('/discover');
  await waitFor(() => wrapper.find('[data-card]').exists());
  const headings = wrapper.findAll('h2').map((heading) => heading.text());
  expect(headings.slice(0, 3)).toEqual(['Trending', 'Popular', 'Coming soon']);
  expect(headings[3]).toMatch(/^Because you have /);
  expect(headings.slice(4)).toEqual([
    'Top in Action',
    'Top in Action & Adventure',
    'Top in Comedy',
    'Top in Drama',
    'Top in Fantasy',
    'Top in Sci-Fi',
  ]);
  expect(wrapper.get('h2 a').attributes('href')).toMatch(/^\/library\/[\w-]+$/);

  expect(cardNamed(wrapper, 'Trending', 'Arrival').attributes('data-card')).toBe('new');
  expect(cardNamed(wrapper, 'Popular', 'Dune: Part Two').attributes('data-card')).toBe('owned');
  expect(cardNamed(wrapper, 'Popular', 'Flow').attributes('data-card')).toBe('wanted');
  // Every card opens its detail view. One in the library has nothing to add.
  expect(cardNamed(wrapper, 'Trending', 'Arrival').get('a').attributes('href')).toBe(
    '/discover/title/tmdb/film/329865',
  );
  const owned = cardNamed(wrapper, 'Popular', 'Dune: Part Two');
  expect(owned.get('a').attributes('href')).toMatch(/^\/discover\/title\/tmdb\/film\/\d+$/);
  expect(owned.find('[aria-label^="Add "]').exists()).toBe(false);
  // Posters come through the server's image route, and wait until they are near.
  expect(owned.get('img').attributes()).toMatchObject({
    src: expect.stringMatching(/^\/api\/images\//) as unknown,
    loading: 'lazy',
  });
});

it('shows one media type at a time', async () => {
  const { wrapper, router } = await open('/discover?type=anime');
  await waitFor(() => wrapper.find('[data-card]').exists());
  const types = wrapper.findAll('[data-card]').map((card) => card.text());
  expect(types.every((text) => text.includes('Anime'))).toBe(true);
  expect(wrapper.get('[role="combobox"][aria-label="Media type"]').text()).toBe('Anime');
  await wrapper
    .get('[role="group"][aria-label="Media type"] button[aria-pressed="true"]')
    .trigger('click');
  await waitFor(() => router.currentRoute.value.query['type'] === undefined);
  expect(wrapper.get('[role="combobox"][aria-label="Media type"]').text()).toBe('All types');
});

it('adds a title in one tap with the default profile and folder', async () => {
  const add = vi.spyOn(api.library, 'add');
  const { wrapper } = await open('/discover');
  await waitFor(() => wrapper.find('[data-card]').exists());
  await cardNamed(wrapper, 'Trending', 'Arrival')
    .get('[aria-label="Add Arrival"]')
    .trigger('click');

  await waitFor(() => cardNamed(wrapper, 'Trending', 'Arrival').text().includes('Added'));
  const settings = await api.settings.get();
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({
      mediaType: 'film',
      monitored: true,
      searchNow: true,
      qualityProfileId: settings.defaultQualityProfiles.film,
      rootFolder: '/media/films',
    }) as unknown,
  });
  // The card shows it is in the library, wherever else it is shown too.
  const card = cardNamed(wrapper, 'Trending', 'Arrival');
  expect(card.attributes('data-card')).not.toBe('new');
  expect(card.find('[aria-label="Add Arrival"]').exists()).toBe(false);
});

it('says why a title could not be added', async () => {
  const { wrapper } = await open('/discover');
  await waitFor(() => wrapper.find('[data-card]').exists());
  server.use(
    http.post('/api/library', () =>
      HttpResponse.json(
        {
          type: 'urn:arrhub:problem:validation',
          title: 'There is no media folder for films',
          status: 400,
        },
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ),
  );
  await cardNamed(wrapper, 'Trending', 'Sinners')
    .get('[aria-label="Add Sinners"]')
    .trigger('click');
  await waitFor(() =>
    cardNamed(wrapper, 'Trending', 'Sinners').text().includes('There is no media folder'),
  );
  expect(cardNamed(wrapper, 'Trending', 'Sinners').attributes('data-card')).toBe('new');
});

it('opens the detail view when a card is tapped', async () => {
  const { wrapper, router } = await open('/discover');
  await waitFor(() => wrapper.find('[data-card]').exists());
  await cardNamed(wrapper, 'Trending', 'Arrival').get('a').trigger('click');
  await waitFor(() => router.currentRoute.value.path === '/discover/title/tmdb/film/329865');
  await waitFor(() => wrapper.find('h1').text() === 'Arrival');
});

it('says films and series need a TMDB key when the server has none', async () => {
  server.use(
    http.get('/api/discover', () =>
      HttpResponse.json({
        rows: [],
        unavailable: [
          { mediaType: 'film', reason: 'tmdb_key_missing' },
          { mediaType: 'series', reason: 'tmdb_key_missing' },
        ],
      }),
    ),
  );
  const { wrapper, router } = await open('/discover?type=film');
  const notice = await waitFor(() => wrapper.find('[data-notice="tmdb"]').element);
  expect(notice.textContent).toContain('Films and series need a TMDB key');
  expect(notice.textContent).toContain('ARRHUB_SECRET_TMDB');
  expect(notice.querySelector('a')?.getAttribute('href')).toBe('/settings/system');
  // The notice explains the empty filter, so there is no "Nothing to suggest" as well.
  expect(wrapper.text()).not.toContain('Nothing to suggest');

  await router.replace('/discover?type=anime');
  await waitFor(() => !wrapper.find('[data-notice="tmdb"]').exists());
});

it('says when the suggestions could not load', async () => {
  server.use(http.get('/api/discover', () => HttpResponse.error()));
  const { wrapper } = await open('/discover');
  await waitFor(() => wrapper.text().includes("Discover didn't load"));
});
