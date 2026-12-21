import type { LibrarySection, LibraryTitle, TitleId, TitleStatus } from '@arrhub/contracts';
import { useLocalStorage } from '@vueuse/core';
import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import { api } from '@/api';
import { useServerEvent } from '@/api/live-events';
import { useResource } from '@/stores/_base/resource';
import { mediaSections } from './sections';
import type { TitleState } from './title-state';

/** v1's orders, each in the one direction it had. v1's Rating is left out: no rating is stored. */
export const librarySorts = [
  { value: 'title', label: 'Title', query: 'title' },
  { value: 'added', label: 'Recently added', query: '-createdAt' },
  { value: 'year', label: 'Year', query: '-year' },
] as const;
export type LibrarySort = (typeof librarySorts)[number]['value'];

interface StateQuery {
  downloading: boolean;
  status?: TitleStatus[];
  monitored?: boolean;
}

/** v1's filters in its order, then Missing, which only V2 has. They match what the icons say. */
export const libraryFilters: readonly {
  value: TitleState;
  label: string;
  query: StateQuery;
  /** The only section where a title can be in this state. */
  only?: LibrarySection;
}[] = [
  { value: 'downloading', label: 'Downloading', query: { downloading: true } },
  {
    value: 'downloaded',
    label: 'Downloaded',
    query: { downloading: false, status: ['downloaded'] },
  },
  { value: 'wanted', label: 'Wanted', query: { downloading: false, status: ['wanted'] } },
  {
    value: 'unmonitored',
    label: 'Unmonitored',
    query: { downloading: false, status: ['missing'], monitored: false },
  },
  {
    // A monitored show that lacks episodes, none of them monitored.
    value: 'missing',
    label: 'Missing',
    query: { downloading: false, status: ['missing'], monitored: true },
    only: 'tv',
  },
];
export type LibraryFilter = TitleState | 'all';

export const filtersOf = (section: LibrarySection) =>
  libraryFilters.filter(({ only }) => only === undefined || only === section);

/** How many titles one request asks for, and how many more "Show more" adds. */
export const pageSize = 120;

interface SectionPage {
  items: LibraryTitle[];
  /** How many fit the filter and the search. */
  total: number;
  /** How many the section has in all. */
  sectionTotal: number;
}

const defineSectionStore = (section: LibrarySection) =>
  defineStore(`library-${section}`, () => {
    // Kept in the browser, for each section on its own.
    const saved = useLocalStorage(
      `arrhub.library.${section}`,
      { sort: 'title', filter: 'all' },
      { mergeDefaults: true },
    );
    // A stored choice may be one this version doesn't have.
    const sort = computed(
      () => librarySorts.find(({ value }) => value === saved.value.sort) ?? librarySorts[0],
    );
    const filter = computed(() =>
      filtersOf(section).find(({ value }) => value === saved.value.filter),
    );
    const search = shallowRef('');
    const pages = shallowRef(1);

    const resource = useResource(
      async (signal): Promise<SectionPage> => {
        const text = search.value.trim();
        const query = {
          section,
          sort: sort.value.query,
          pageSize,
          ...filter.value?.query,
          ...(text && { search: text }),
        };
        const [whole, answers] = await Promise.all([
          // The filter box counts the whole section, whatever is filtered.
          filter.value || text
            ? api.library.list({ query: { section, pageSize: 1 }, signal })
            : undefined,
          Promise.all(
            Array.from({ length: pages.value }, (_, index) =>
              api.library.list({ query: { ...query, page: index + 1 }, signal }),
            ),
          ),
        ]);
        const total = answers[0]?.total ?? 0;
        return {
          items: answers.flatMap((answer) => answer.items),
          total,
          sectionTotal: whole?.total ?? total,
        };
      },
      {
        // A new download or file changes a title's state.
        refetchOn: ['grab', 'import_done'],
        isEmpty: ({ items }) => items.length === 0,
      },
    );

    // Progress alone changes nothing here, only a download that joins or leaves the queue.
    const downloads = new Set<string>();
    useServerEvent('queue_progress', ({ items, removed }) => {
      const joined = items.filter(({ id }) => !downloads.has(id));
      for (const { id } of joined) downloads.add(id);
      for (const id of removed) downloads.delete(id);
      if (joined.length > 0 || removed.length > 0) resource.stale();
    });

    /** Loads again from the first page, with what is given changed. */
    const change = (next: { sort?: LibrarySort; filter?: LibraryFilter; search?: string }) => {
      const { search: text, ...choices } = next;
      if (text !== undefined) search.value = text;
      saved.value = { ...saved.value, ...choices };
      pages.value = 1;
      void resource.refresh();
    };

    const showMore = () => {
      pages.value += 1;
      void resource.refresh();
    };

    /** Takes a removed title out at once, before the next answer. */
    const drop = (titleId: TitleId) => {
      const page = resource.data.value;
      if (!page?.items.some(({ id }) => id === titleId)) return;
      resource.set({
        items: page.items.filter(({ id }) => id !== titleId),
        total: page.total - 1,
        sectionTotal: page.sectionTotal - 1,
      });
    };

    return { ...resource, sort, filter, search, change, showMore, drop };
  });

const sectionStores = new Map(mediaSections.map(({ id }) => [id, defineSectionStore(id)]));

/** The titles of one section, as its sort, filter and search ask. */
export const useSectionStore = (section: LibrarySection) => {
  const useStore = sectionStores.get(section);
  if (!useStore) throw new Error(`There is no ${section} section`);
  return useStore();
};

/** What concerns the whole library, whichever section shows it. */
export const useLibraryStore = defineStore('library', () => {
  const sections = mediaSections.map(({ id }) => useSectionStore(id));

  /** A title some section has loaded. */
  const listed = (titleId: string) =>
    sections.flatMap(({ data }) => data?.items ?? []).find(({ id }) => id === titleId);

  /** What the library screen says once, after a title is removed. Taken by `takeNotice`. */
  const notice = shallowRef('');
  const takeNotice = () => {
    const text = notice.value;
    notice.value = '';
    return text;
  };

  /** Removes a title, and its files from disk when `deleteFiles`. */
  const remove = async (title: { id: TitleId; title: string }, deleteFiles: boolean) => {
    await api.library.remove({ params: { titleId: title.id }, query: { deleteFiles } });
    notice.value = deleteFiles
      ? `Removed ${title.title} and deleted its files`
      : `Removed ${title.title} from the library`;
    for (const section of sections) section.drop(title.id);
  };

  return { listed, notice, takeNotice, remove };
});
