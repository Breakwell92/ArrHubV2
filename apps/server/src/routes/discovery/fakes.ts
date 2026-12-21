// For tests only: AniList that can browse, as the real provider does, with no network.
import type { MetadataTitle } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import type { FakeMetadataEntry } from '@arrhub/contracts/fakes';
import type {
  AniListBrowsedTitle,
  AniListBrowseFilter,
  AniListBrowser,
} from '@arrhub/metadata-anilist';

export interface FakeAniListEntry extends FakeMetadataEntry {
  genres?: string[];
  /** AniList ids of the anime this one is recommended for. */
  likes?: string[];
}

/** Browses its entries by name, genre, format and year, and recommends by `likes`. */
export class FakeAniList extends FakeMetadataProvider implements AniListBrowser {
  readonly browsed: AniListBrowseFilter[] = [];
  readonly #entries: FakeAniListEntry[];

  constructor(entries: FakeAniListEntry[]) {
    super({ id: 'anilist', entries });
    this.#entries = entries;
  }

  browse(filter: AniListBrowseFilter): Promise<AniListBrowsedTitle[]> {
    this.browsed.push(filter);
    const fits = ({ title, genres = [], likes = [] }: FakeAniListEntry) =>
      (filter.likeId === undefined || likes.includes(filter.likeId)) &&
      (filter.search === undefined || matches(title, filter.search)) &&
      (filter.genres ?? []).every((genre) => genres.includes(genre)) &&
      (filter.formats === undefined ||
        (title.format !== undefined && filter.formats.includes(title.format))) &&
      (filter.yearFrom === undefined || (title.year ?? 0) >= filter.yearFrom) &&
      (filter.yearTo === undefined || (title.year ?? 9999) <= filter.yearTo);
    return Promise.resolve(
      this.#entries
        .filter(fits)
        .slice(0, filter.limit ?? 20)
        .map(({ title, genres = [] }) => ({ title, genres })),
    );
  }
}

const matches = (title: MetadataTitle, search: string) =>
  title.title.toLowerCase().includes(search.toLowerCase());
