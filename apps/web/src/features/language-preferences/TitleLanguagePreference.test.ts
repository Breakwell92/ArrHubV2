import type { LibraryTitleDetail, TitleId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/api';
import TitleLanguagePreference from './TitleLanguagePreference.vue';

type Title = Pick<LibraryTitleDetail, 'id' | 'mediaType' | 'languagePreference' | 'files'>;

const withFiles = {
  id: 'title-1' as TitleId,
  mediaType: 'anime',
  languagePreference: 'english_required',
  files: [{} as LibraryTitleDetail['files'][number], {} as LibraryTitleDetail['files'][number]],
} satisfies Title;
const withoutFiles = { id: 'title-2' as TitleId, mediaType: 'film', files: [] } satisfies Title;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api.language, 'getSettings').mockResolvedValue({
    libraryDefault: 'any',
    animeDefault: 'english_preferred',
    confidenceThreshold: 0.8,
  });
});

const mountFor = async (title: Title) => {
  const wrapper = mount(TitleLanguagePreference, {
    props: { title },
    global: { plugins: [createPinia()] },
  });
  await flushPromises();
  return wrapper;
};

it("shows the title's own preference, and what the default for its type is", async () => {
  const wrapper = await mountFor(withFiles);
  const checked = wrapper.get<HTMLInputElement>('[data-choice="english_required"] input');
  expect(checked.element.checked).toBe(true);
  expect(wrapper.get('[data-choice="default"]').text()).toContain('default: English preferred');

  const film = await mountFor(withoutFiles);
  const following = film.get<HTMLInputElement>('[data-choice="default"] input');
  expect(following.element.checked).toBe(true);
  expect(film.get('[data-choice="default"]').text()).toContain('default: Any language');
});

it('saves a new preference, then offers to re-check the files', async () => {
  const set = vi.spyOn(api.language, 'setTitlePreference').mockResolvedValue(undefined);
  const recheck = vi.spyOn(api.language, 'recheckTitle').mockResolvedValue(undefined);
  const wrapper = await mountFor(withFiles);

  await wrapper.get('[data-choice="original_preferred"] input').setValue(true);
  await flushPromises();
  expect(set).toHaveBeenCalledWith({
    params: { titleId: 'title-1' },
    body: { preference: 'original_preferred' },
  });
  expect(wrapper.emitted('saved')).toEqual([['original_preferred']]);
  expect(wrapper.get('[role="status"]').text()).toBe('Saved: Original preferred.');
  const offer = wrapper.get('[data-testid="recheck-offer"]');
  expect(offer.text()).toContain('This title already has its 2 files.');
  expect(recheck).not.toHaveBeenCalled();

  const button = offer.findAll('button').find((candidate) => candidate.text() === 'Re-check files');
  await button?.trigger('click');
  await flushPromises();
  expect(recheck).toHaveBeenCalledWith({ params: { titleId: 'title-1' } });
  expect(wrapper.find('[data-testid="recheck-offer"]').exists()).toBe(false);
  expect(wrapper.text()).toContain('Re-checking in the background');
});

it('saves following the default as null, and can turn the offer down', async () => {
  const set = vi.spyOn(api.language, 'setTitlePreference').mockResolvedValue(undefined);
  const wrapper = await mountFor(withFiles);
  await wrapper.get('[data-choice="default"] input').setValue(true);
  await flushPromises();
  expect(set).toHaveBeenCalledWith({ params: { titleId: 'title-1' }, body: { preference: null } });
  const notNow = wrapper.findAll('button').find((candidate) => candidate.text() === 'Not now');
  await notNow?.trigger('click');
  expect(wrapper.find('[data-testid="recheck-offer"]').exists()).toBe(false);
});

it('offers no re-check when the title has no files', async () => {
  vi.spyOn(api.language, 'setTitlePreference').mockResolvedValue(undefined);
  const wrapper = await mountFor(withoutFiles);
  await wrapper.get('[data-choice="english_required"] input').setValue(true);
  await flushPromises();
  expect(wrapper.emitted('saved')).toEqual([['english_required']]);
  expect(wrapper.find('[data-testid="recheck-offer"]').exists()).toBe(false);
});

it('puts the old choice back when saving fails', async () => {
  vi.spyOn(api.language, 'setTitlePreference').mockRejectedValue(
    new ApiError({ type: 'about:blank', title: 'Not Found', status: 404, detail: 'No such title' }),
  );
  const wrapper = await mountFor(withFiles);
  await wrapper.get('[data-choice="any"] input').setValue(true);
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain('No such title');
  const kept = wrapper.get<HTMLInputElement>('[data-choice="english_required"] input');
  expect(kept.element.checked).toBe(true);
  expect(wrapper.emitted('saved')).toBeUndefined();
});
