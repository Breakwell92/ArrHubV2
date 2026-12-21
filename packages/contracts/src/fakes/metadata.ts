import type {
  CallOptions,
  DiscoverRequest,
  DiscoverRow,
  MetadataChildren,
  MetadataGame,
  MetadataGameDescriber,
  MetadataGamePlatform,
  MetadataGameRelease,
  MetadataProvider,
  MetadataRef,
  MetadataSource,
  MetadataTitle,
} from '../plugins/index.js';
import { Fake } from './fake.js';

export interface FakeMetadataEntry {
  title: MetadataTitle;
  children?: MetadataChildren;
  /** A game's platforms, which `game` gives. */
  platforms?: MetadataGamePlatform[];
  /** A game's release dates, which `game` gives as they are here. */
  releaseDates?: MetadataGameRelease[];
}

export class FakeMetadataProvider
  extends Fake<'search' | 'get' | 'getChildren' | 'discover' | 'game'>
  implements MetadataProvider, MetadataGameDescriber
{
  readonly id: MetadataSource;
  entries: FakeMetadataEntry[];
  rows: DiscoverRow[];

  constructor(
    seed: { id?: MetadataSource; entries?: FakeMetadataEntry[]; rows?: DiscoverRow[] } = {},
  ) {
    super();
    this.id = seed.id ?? 'tmdb';
    this.entries = seed.entries ?? [];
    this.rows = seed.rows ?? [];
  }

  search(
    query: Parameters<MetadataProvider['search']>[0],
    options?: CallOptions,
  ): Promise<MetadataTitle[]> {
    const text = query.text.toLowerCase();
    return this.respond('search', [query], options, () =>
      this.entries
        .map((entry) => entry.title)
        .filter(
          (title) =>
            title.mediaType === query.mediaType &&
            (query.year === undefined || title.year === query.year) &&
            [title.title, ...title.alternativeTitles].some((name) =>
              name.toLowerCase().includes(text),
            ),
        ),
    );
  }

  get(ref: MetadataRef, options?: CallOptions): Promise<MetadataTitle | undefined> {
    return this.respond('get', [ref], options, () => this.#find(ref)?.title);
  }

  getChildren(ref: MetadataRef, options?: CallOptions): Promise<MetadataChildren | undefined> {
    return this.respond('getChildren', [ref], options, () => this.#find(ref)?.children);
  }

  /** Returns every seeded row with the titles of the media type asked for. */
  discover(request: DiscoverRequest, options?: CallOptions): Promise<DiscoverRow[]> {
    return this.respond('discover', [request], options, () =>
      this.rows
        .map((row) => ({
          ...row,
          titles: row.titles.filter((title) => title.mediaType === request.mediaType),
        }))
        .filter((row) => row.titles.length > 0),
    );
  }

  /** A seeded game with its platforms and release dates, which are empty unless seeded. */
  game(ref: MetadataRef, options?: CallOptions): Promise<MetadataGame | undefined> {
    return this.respond('game', [ref], options, () => {
      const entry = ref.mediaType === 'game' ? this.#find(ref) : undefined;
      return entry
        ? {
            title: entry.title,
            platforms: entry.platforms ?? [],
            releaseDates: entry.releaseDates ?? [],
          }
        : undefined;
    });
  }

  #find(ref: MetadataRef): FakeMetadataEntry | undefined {
    return this.entries.find(
      ({ title }) => title.mediaType === ref.mediaType && title.externalIds[ref.source] === ref.id,
    );
  }
}
