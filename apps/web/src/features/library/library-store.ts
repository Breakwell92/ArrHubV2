import type { LibraryTitle, TitleId, TitleStatus } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import { type LibraryMediaType, libraryMediaTypes } from './format';

export const librarySorts = [
  { value: 'title', label: 'Title, A to Z' },
  { value: '-title', label: 'Title, Z to A' },
  { value: '-createdAt', label: 'Recently added' },
  { value: '-year', label: 'Newest first' },
  { value: 'year', label: 'Oldest first' },
] as const;
export type LibrarySort = (typeof librarySorts)[number]['value'];

export interface LibraryFilters {
  search: string;
  mediaType?: LibraryMediaType;
  status?: TitleStatus;
  sort: LibrarySort;
}

export const defaultFilters: LibraryFilters = { search: '', sort: 'title' };

/** How many titles one request asks for, and how many more "Show more" adds. */
export const pageSize = 120;

/** Films, series and anime in the library, as the filters ask. */
export const useLibraryStore = defineStore('library', () => {
  const filters = shallowRef<LibraryFilters>(defaultFilters);
  const pages = shallowRef(1);

  const resource = useResource(
    async (signal) => {
      const { search, mediaType, status, sort } = filters.value;
      const query = {
        sort,
        pageSize,
        ...(search.trim() && { search: search.trim() }),
        mediaType: mediaType ? [mediaType] : [...libraryMediaTypes],
        ...(status && { status: [status] }),
      };
      const answers = await Promise.all(
        Array.from({ length: pages.value }, (_, index) =>
          api.library.list({ query: { ...query, page: index + 1 }, signal }),
        ),
      );
      const items: LibraryTitle[] = answers.flatMap((answer) => answer.items);
      return { items, total: answers[0]?.total ?? 0 };
    },
    {
      // A new file can change a title's status.
      refetchOn: ['import_done'],
      isEmpty: ({ items }) => items.length === 0,
    },
  );

  /** Loads again with new filters, from the first page. */
  const setFilters = (next: LibraryFilters) => {
    filters.value = next;
    pages.value = 1;
    void resource.refresh();
  };

  const showMore = () => {
    pages.value += 1;
    void resource.refresh();
  };

  /** What the library screen says once, after a title is removed. Taken by `takeNotice`. */
  const notice = shallowRef('');
  const takeNotice = () => {
    const text = notice.value;
    notice.value = '';
    return text;
  };

  /** Removes a title, and its files from disk when `deleteFiles`, then loads the list again. */
  const remove = async (title: { id: TitleId; title: string }, deleteFiles: boolean) => {
    await api.library.remove({ params: { titleId: title.id }, query: { deleteFiles } });
    notice.value = deleteFiles
      ? `Removed ${title.title} and deleted its files`
      : `Removed ${title.title} from the library`;
    void resource.refresh();
  };

  return { ...resource, filters, setFilters, showMore, notice, takeNotice, remove };
});
