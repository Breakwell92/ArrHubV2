import type { LibraryTitleDetail, TitleDetails } from '@arrhub/contracts';
import { computed, onScopeDispose, type Ref, shallowRef, watch } from 'vue';
import { api } from '@/api';
import { detailParams } from '@/features/discover/links';

/**
 * What the metadata provider says about a library title beyond what is stored: genres, rating,
 * cast and titles like it. Display only, so it is never sent to a model. It is an extra, so while
 * it loads, or when the provider can't be reached, the page simply goes without.
 */
export const useTitleAbout = (title: Readonly<Ref<LibraryTitleDetail | undefined>>) => {
  const about = shallowRef<TitleDetails>();
  let request: AbortController | undefined;
  onScopeDispose(() => request?.abort());

  // By its address, as saving a setting replaces the title without changing what it is.
  const address = computed(() => {
    const params = title.value && detailParams(title.value);
    return params && JSON.stringify(params);
  });
  watch(
    address,
    async () => {
      request?.abort();
      about.value = undefined;
      const params = title.value && detailParams(title.value);
      if (!params) return;
      const current = new AbortController();
      request = current;
      try {
        const answer = await api.metadata.details({ params, signal: current.signal });
        if (request === current) about.value = answer;
      } catch {
        // The page is whole without it.
      }
    },
    { immediate: true },
  );
  return about;
};
