import type {
  CallOptions,
  DiscoverRequest,
  DiscoverRow,
  MetadataAlbum,
  MetadataAlbumEdition,
  MetadataAlbumEditionDetails,
  MetadataAlbumsFilter,
  MetadataArtist,
  MetadataCacheReader,
  MetadataChildren,
  MetadataGame,
  MetadataGameDescriber,
  MetadataGamePlatform,
  MetadataGameRelease,
  MetadataMusicDescriber,
  MetadataProvider,
  MetadataRef,
  MetadataSource,
  MetadataTitle,
  MetadataTrackMatch,
} from '../plugins/index.js';
import { Fake } from './fake.js';

export interface FakeMetadataEntry {
  title: MetadataTitle;
  children?: MetadataChildren;
  /** A game's platforms, which `game` gives. */
  platforms?: MetadataGamePlatform[];
  /** A game's release dates, which `game` gives as they are here. */
  releaseDates?: MetadataGameRelease[];
  /** An album's artist credit and types, which the music methods give beside its title. */
  album?: Omit<MetadataAlbum, 'title'>;
  /** An album's editions with their track lists, for `releases` and `release`. */
  editions?: MetadataAlbumEditionDetails[];
}

const keyOf = (ref: MetadataRef) => `${ref.source}:${ref.mediaType}:${ref.id}`;

const onlyInDetails = new Set(['artist', 'artistIds', 'tracks']);

type MusicMethod =
  | 'searchArtists'
  | 'artist'
  | 'searchAlbums'
  | 'searchTracks'
  | 'album'
  | 'artistAlbums'
  | 'releases'
  | 'release';

export class FakeMetadataProvider
  extends Fake<'search' | 'get' | 'getMany' | 'getChildren' | 'discover' | 'game' | MusicMethod>
  implements MetadataProvider, MetadataGameDescriber, MetadataMusicDescriber, MetadataCacheReader
{
  readonly id: MetadataSource;
  entries: FakeMetadataEntry[];
  rows: DiscoverRow[];
  /** Artists, for the music methods. */
  artists: MetadataArtist[];

  constructor(
    seed: {
      id?: MetadataSource;
      entries?: FakeMetadataEntry[];
      rows?: DiscoverRow[];
      artists?: MetadataArtist[];
    } = {},
  ) {
    super();
    this.id = seed.id ?? 'tmdb';
    this.entries = seed.entries ?? [];
    this.rows = seed.rows ?? [];
    this.artists = seed.artists ?? [];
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
    return this.respond('get', [ref], options, () => this.#remember(ref)?.title);
  }

  /** The seeded titles of those refs, as `get` gives them. */
  getMany(refs: readonly MetadataRef[], options?: CallOptions): Promise<MetadataTitle[]> {
    return this.respond('getMany', [refs], options, () =>
      refs.flatMap((ref) => {
        const entry = this.#remember(ref);
        return entry ? [entry.title] : [];
      }),
    );
  }

  /** A title that `get`, `getMany` or `game` gave since the last `forget`, as a cache would hold it. */
  cached(ref: MetadataRef): MetadataTitle | undefined {
    return this.#seen.has(keyOf(ref)) ? this.#find(ref)?.title : undefined;
  }

  /** Empties what `cached` gives, as if it had all expired. */
  forget(): void {
    this.#seen.clear();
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
      const entry = ref.mediaType === 'game' ? this.#remember(ref) : undefined;
      return entry
        ? {
            title: entry.title,
            platforms: entry.platforms ?? [],
            releaseDates: entry.releaseDates ?? [],
          }
        : undefined;
    });
  }

  /** Seeded artists whose name holds the text. */
  searchArtists(text: string, options?: CallOptions): Promise<MetadataArtist[]> {
    const words = text.trim().toLowerCase();
    return this.respond('searchArtists', [text], options, () =>
      words === '' ? [] : this.artists.filter(({ name }) => name.toLowerCase().includes(words)),
    );
  }

  artist(id: string, options?: CallOptions): Promise<MetadataArtist | undefined> {
    return this.respond('artist', [id], options, () =>
      this.artists.find((artist) => artist.id === id),
    );
  }

  /** Seeded albums whose title holds the text, that year's first. */
  searchAlbums(text: string, year?: number, options?: CallOptions): Promise<MetadataAlbum[]> {
    const words = text.trim().toLowerCase();
    return this.respond('searchAlbums', [text, year], options, () => {
      const found = this.#albums().filter(
        ({ title }) => words !== '' && title.title.toLowerCase().includes(words),
      );
      return [
        ...found.filter(({ title }) => title.year === year),
        ...found.filter(({ title }) => title.year !== year),
      ];
    });
  }

  /** Tracks of the seeded editions whose title holds the text, each with the album it is on. */
  searchTracks(text: string, options?: CallOptions): Promise<MetadataTrackMatch[]> {
    const words = text.trim().toLowerCase();
    return this.respond('searchTracks', [text], options, () =>
      this.entries.flatMap(({ title, album, editions }) => {
        if (title.mediaType !== 'music' || words === '') return [];
        const on: MetadataAlbum = { artistIds: [], secondaryTypes: [], ...album, title };
        return (editions?.[0]?.tracks ?? [])
          .filter((track) => track.title.toLowerCase().includes(words))
          .map((track) => {
            const artist = track.artist ?? on.artist;
            return {
              recordingId: track.recordingId ?? track.title,
              title: track.title,
              ...(artist !== undefined && { artist }),
              artistIds: on.artistIds,
              ...(track.lengthSeconds !== undefined && { lengthSeconds: track.lengthSeconds }),
              albums: [on],
            };
          });
      }),
    );
  }

  album(id: string, options?: CallOptions): Promise<MetadataAlbum | undefined> {
    return this.respond('album', [id], options, () =>
      this.#albums().find(({ title }) => title.externalIds[this.id] === id),
    );
  }

  /** The artist's seeded albums of the types asked for, album and EP by default, oldest first. */
  artistAlbums(
    artistId: string,
    filter: MetadataAlbumsFilter = {},
    options?: CallOptions,
  ): Promise<MetadataAlbum[]> {
    const types: readonly string[] = filter.types?.length ? filter.types : ['album', 'ep'];
    return this.respond('artistAlbums', [artistId, filter], options, () =>
      this.#albums()
        .filter(
          (album) =>
            album.artistIds.includes(artistId) &&
            types.includes((album.primaryType ?? 'other').toLowerCase()) &&
            (filter.includeSecondary === true || album.secondaryTypes.length === 0),
        )
        .sort((left, right) => (left.title.year ?? Infinity) - (right.title.year ?? Infinity)),
    );
  }

  /** The album's seeded editions, without their tracks. */
  releases(albumId: string, options?: CallOptions): Promise<MetadataAlbumEdition[]> {
    return this.respond('releases', [albumId], options, () => {
      const entry = this.entries.find(
        ({ title }) => title.mediaType === 'music' && title.externalIds[this.id] === albumId,
      );
      return (entry?.editions ?? []).map(
        (edition) =>
          Object.fromEntries(
            Object.entries(edition).filter(([key]) => !onlyInDetails.has(key)),
          ) as MetadataAlbumEdition,
      );
    });
  }

  release(id: string, options?: CallOptions): Promise<MetadataAlbumEditionDetails | undefined> {
    return this.respond('release', [id], options, () =>
      this.entries.flatMap((entry) => entry.editions ?? []).find((edition) => edition.id === id),
    );
  }

  #albums(): MetadataAlbum[] {
    return this.entries.flatMap(({ title, album }) =>
      title.mediaType === 'music' ? [{ artistIds: [], secondaryTypes: [], ...album, title }] : [],
    );
  }

  readonly #seen = new Set<string>();

  #remember(ref: MetadataRef): FakeMetadataEntry | undefined {
    const entry = this.#find(ref);
    if (entry) this.#seen.add(keyOf(ref));
    return entry;
  }

  #find(ref: MetadataRef): FakeMetadataEntry | undefined {
    return this.entries.find(
      ({ title }) => title.mediaType === ref.mediaType && title.externalIds[ref.source] === ref.id,
    );
  }
}
