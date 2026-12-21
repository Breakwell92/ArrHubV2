import { HttpResponse, http } from 'msw';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { useTestApp, waitFor } from '../../../mock/test-app';

const { server, open } = useTestApp();

type Wrapper = Awaited<ReturnType<typeof open>>['wrapper'];
/** The title itself, not the cards of titles like it. */
const heading = (wrapper: Wrapper) => wrapper.get('section[aria-labelledby="discover-title-name"]');

it('shows a film with its facts, cast and titles like it', async () => {
  const { wrapper } = await open('/discover/title/tmdb/film/329865');
  await waitFor(() => wrapper.find('h1').text() === 'Arrival');
  expect(wrapper.text()).toContain('2016 · Film · 112 min');
  expect(wrapper.get('[aria-label^="Rated"]').text()).toBe('7.5');
  expect(wrapper.findAll('[aria-label="Genres"] li').map((genre) => genre.text())).toEqual([
    'Drama',
    'Mystery',
  ]);
  expect(wrapper.text()).toContain('A short description of Arrival.');
  expect(document.title).toBe('Arrival · ArrHub');

  const cast = wrapper.get('ul[aria-label="Cast"]').findAll('[data-person]');
  expect(cast).toHaveLength(3);
  const first = cast[0];
  expect(first?.get('a').attributes('href')).toMatch(/^\/discover\/person\/tmdb\/\d+$/);
  expect(first?.get('img').attributes('src')).toMatch(/^\/api\/images\/person-\d+$/);

  const more = wrapper.get('section[aria-labelledby] ul[aria-label="More like this"]');
  await waitFor(() => more.find('[data-card]').exists());
  const links = more.findAll('[data-card] a').map((link) => link.attributes('href'));
  expect(links.every((href) => href?.startsWith('/discover/title/tmdb/film/'))).toBe(true);
  expect(links).not.toContain('/discover/title/tmdb/film/329865');
});

it('adds the title in a tap, then links to it in the library', async () => {
  const add = vi.spyOn(api.library, 'add');
  const { wrapper } = await open('/discover/title/tmdb/film/329865');
  const button = await waitFor(() => wrapper.find('button[aria-label="Add Arrival"]').element);
  (button as HTMLButtonElement).click();
  await waitFor(() => heading(wrapper).text().includes('Open in library'));
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({
      mediaType: 'film',
      externalIds: { tmdb: '329865' },
    }) as unknown,
  });
  expect(heading(wrapper).get('a[href^="/library/"]').text()).toContain('Open in library');
});

it('links a title already in the library instead of adding it', async () => {
  const { items } = await api.library.list({ query: { mediaType: ['film'] } });
  const owned = items.find((title) => title.externalIds.tmdb !== undefined);
  if (!owned) throw new Error('no film in the mock library');
  const { wrapper } = await open(`/discover/title/tmdb/film/${owned.externalIds.tmdb ?? ''}`);
  await waitFor(() => wrapper.find('section[aria-labelledby="discover-title-name"]').exists());
  expect(heading(wrapper).text()).toContain('In library');
  expect(heading(wrapper).find(`a[href="/library/${owned.id}"]`).exists()).toBe(true);
  expect(heading(wrapper).find('button[aria-label^="Add "]').exists()).toBe(false);
});

it("shows an anime's characters with their Japanese and English voices", async () => {
  const { wrapper } = await open('/discover/title/anilist/anime/153518');
  await waitFor(() => wrapper.find('[data-character]').exists());
  expect(wrapper.find('ul[aria-label="Cast"]').exists()).toBe(false);
  const character = wrapper.get('[data-character]');
  const voices = character.findAll('[aria-label="Voiced by"] a');
  expect(voices.map((voice) => voice.text().slice(0, 2))).toEqual(['JP', 'EN']);
  expect(voices[0]?.attributes('href')).toMatch(/^\/discover\/person\/anilist\/\d+$/);
  expect(wrapper.text()).toContain('12 episodes');
});

it('says films need a TMDB key when the server has none', async () => {
  server.use(
    http.get('/api/discover/details/:provider/:mediaType/:id', () =>
      HttpResponse.json(
        { type: 'about:blank', title: 'There is no TMDB key', status: 503 },
        { status: 503, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ),
  );
  const { wrapper } = await open('/discover/title/tmdb/film/329865');
  await waitFor(() => wrapper.find('[data-notice="tmdb"]').exists());
});

it('says when there is no such title', async () => {
  const { wrapper } = await open('/discover/title/tmdb/film/1');
  await waitFor(() => wrapper.text().includes('No such title'));
});
