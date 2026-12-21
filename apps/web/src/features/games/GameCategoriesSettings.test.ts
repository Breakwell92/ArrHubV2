import { DOMWrapper } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { useTestApp, waitFor } from '../../../mock/test-app';

const { open } = useTestApp();

it("changes the platforms an indexer's category holds, and puts the default back", async () => {
  const set = vi.spyOn(api.games, 'setCategories');
  const { wrapper } = await open('/settings/game-categories');
  const knaben = await waitFor(() => wrapper.find('[aria-label="Knaben categories"]'));
  const pc = knaben.findAll('li')[1];
  expect(pc?.text()).toContain('PC/Games');
  expect(pc?.text()).toContain('Windows');

  await pc?.get('[aria-label="Change PC/Games for Knaben"]').trigger('click');
  const linux = pc?.findAll('button').find((one) => one.text() === 'Linux');
  await linux?.trigger('click');
  const save = pc?.findAll('button').find((one) => one.text() === 'Save');
  await save?.trigger('click');
  await waitFor(() => pc?.text().includes('Changed'));
  expect(set).toHaveBeenCalledWith({
    params: { indexerId: expect.any(String) as unknown },
    body: { categories: [{ id: 4050, platforms: ['windows', 'linux'] }] },
  });
  expect(pc?.text()).toContain('Linux');

  await pc?.get('[aria-label="Change PC/Games for Knaben"]').trigger('click');
  const reset = pc?.findAll('button').find((one) => one.text() === 'Back to the default');
  if (reset) await new DOMWrapper(reset.element).trigger('click');
  await waitFor(() => !pc?.text().includes('Changed'));
  expect(set).toHaveBeenLastCalledWith(
    expect.objectContaining({ body: { categories: [{ id: 4050, platforms: null }] } }),
  );
});
