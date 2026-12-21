import { expect, it } from 'vitest';
import { useTestApp, waitFor } from '../../../mock/test-app';

const { open } = useTestApp();

it('shows a person with what they are known for, then their other titles', async () => {
  const { wrapper } = await open('/discover/person/tmdb/700001');
  await waitFor(() => wrapper.find('h1').text() === 'Ada Fernwood');
  expect(wrapper.text()).toContain('Acting · Born');
  expect(wrapper.text()).toContain('made-up actor');
  expect(wrapper.get('img').attributes('src')).toBe('/api/images/person-700001');
  expect(document.title).toBe('Ada Fernwood · ArrHub');

  const known = wrapper.get('ul[aria-label="Known for"]');
  await waitFor(() => known.find('[data-card]').exists());
  const links = wrapper.findAll('[data-card] a').map((link) => link.attributes('href'));
  expect(links.length).toBeGreaterThan(0);
  expect(
    links.every((href) => /^\/discover\/title\/tmdb\/(film|series)\/\d+$/.test(href ?? '')),
  ).toBe(true);
});

it("lists an AniList voice actor's anime", async () => {
  const { wrapper } = await open('/discover/person/anilist/800001');
  await waitFor(() => wrapper.find('h1').text() === 'Mio Takarada');
  await waitFor(() => wrapper.find('[data-card]').exists());
  const links = wrapper.findAll('[data-card] a').map((link) => link.attributes('href'));
  expect(links.every((href) => href?.startsWith('/discover/title/anilist/anime/'))).toBe(true);
});

it('says when there is no such person', async () => {
  const { wrapper } = await open('/discover/person/tmdb/1');
  await waitFor(() => wrapper.text().includes('No such person'));
});
