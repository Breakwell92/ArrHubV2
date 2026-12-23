import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DiscoverRow,
  MediaType,
  MetadataAlbum,
  MetadataAlbumEdition,
  MetadataAlbumEditionDetails,
  MetadataAlbumsFilter,
  MetadataArtist,
  MetadataChildren,
  MetadataMusicDescriber,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
  MetadataTrackMatch,
} from '@arrhub/contracts';
import { MusicBrainzClient } from './client.js';
import type { MusicBrainzClientOptions } from './client.js';
import {
  albumOf,
  artistOf,
  mainRelease,
  metadataTracks,
  posterOf,
  releaseDetailsOf,
  releaseOf,
  trackMatchesOf,
} from './map.js';
import {
  ArtistSchema,
  ArtistSearchSchema,
  mbidPattern,
  RecordingSearchSchema,
  ReleaseBrowseSchema,
  ReleaseGroupBrowseSchema,
  ReleaseGroupSchema,
  ReleaseGroupSearchSchema,
  ReleaseSchema,
} from './schemas.js';

const hour = 60 * 60;
const day = 24 * hour;
/** How long each kind of answer is cached, in seconds. MusicBrainz's core data is CC0. */
export const cacheTtl = {
  search: day,
  /** Artists, albums, editions and track lists, which seldom change. */
  lookup: 3 * day,
  coverArt: 7 * day,
};

/** Search results asked for. MusicBrainz gives at most 100. */
const searchLimit = 25;
/** Recordings asked for, which is the most. A known song has dozens, told as one. */
const recordingLimit = 100;
/** Browse pages are 100 entries, MusicBrainz's most. */
const pageSize = 100;
/** At most 1,000 editions or albums, ten requests at a second each. */
const maxPages = 10;

export type MusicBrainzOptions = MusicBrainzClientOptions;

const isMbid = (id: string) => mbidPattern.test(id);

/** The release group a reference names, when it is one. */
const releaseGroupId = (ref: MetadataRef) =>
  ref.mediaType === 'music' && ref.source === 'musicbrainz' && isMbid(ref.id) ? ref.id : undefined;

const isNotFound = (error: unknown) => error instanceof PluginError && error.kind === 'not_found';

/** Undefined for something MusicBrainz doesn't have. */
const unlessMissing = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
};

/**
 * Words for MusicBrainz's search, which uses Lucene syntax. Its operators are escaped, and the
 * text lower-cased so AND, OR and NOT are words. The search ignores case.
 */
const searchText = (text: string) =>
  text.toLowerCase().replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, '\\$&');

/** "Don't" and the like as typed without the apostrophe, which MusicBrainz's search wants. */
const withApostrophe = (word: string): string | undefined => {
  if (/^(?:do|ca|wo|is|did|does|was|are|have|has|had|could|would|should|ai)nt$/i.test(word)) {
    return `${word.slice(0, -1)}'t`;
  }
  const match =
    /^(i(?=[mv])|you|we(?=ve)|they|that|what|it|let|she(?=s)|he(?=s))(m|re|ve|s)$/i.exec(word);
  return match ? `${String(match[1])}'${String(match[2])}` : undefined;
};

/**
 * A recording search for a song by the words of its title, its artist or both, as people type them.
 * Every word has to be in one or the other, or in another name of the song, but for "by", as in
 * "Creep by Radiohead". MusicBrainz gives only the first 100 of what can be thousands, so what marks
 * a known song counts for more: being on a compilation, and having an ISRC and tags.
 */
const recordingQuery = (text: string) => {
  const all = text.trim().split(/\s+/);
  const words = all.filter((word) => /[\p{L}\p{N}]/u.test(word));
  const needed = words.filter((word) => word.toLowerCase() !== 'by');
  const asked = needed.length > 0 ? needed : words.length > 0 ? words : all;
  return [
    '+video:false',
    ...asked.map((word) => {
      const forms = [word, withApostrophe(word)].flatMap((form) => (form ? searchText(form) : []));
      const fields = ['recording', 'alias', 'artist'];
      return `+(${fields.flatMap((field) => forms.map((form) => `${field}:${form}`)).join(' ')})`;
    }),
    `recording:"${searchText(all.join(' '))}"^3`,
    'secondarytype:compilation^2 isrc:*^2 tag:*^2',
  ].join(' ');
};

/**
 * Music from MusicBrainz: albums (release groups), their editions (releases) and track lists, and
 * artists. Cover art comes from the Cover Art Archive. It needs no key.
 */
export class MusicBrainzMetadataProvider implements MetadataProvider, MetadataMusicDescriber {
  readonly id = 'musicbrainz';
  readonly #client: MusicBrainzClient;

  constructor(options: MusicBrainzOptions = {}) {
    this.#client = new MusicBrainzClient(options);
  }

  /** Albums, singles and EPs, best match first. A year puts that year's first. */
  async search(
    query: { mediaType: MediaType; text: string; year?: number },
    options?: CallOptions,
  ): Promise<MetadataTitle[]> {
    if (query.mediaType !== 'music') return [];
    const albums = await this.searchAlbums(query.text, query.year, options);
    return albums.map((album) => album.title);
  }

  /** Albums, singles and EPs with their artists, best match first. A year puts that year's first. */
  async searchAlbums(text: string, year?: number, options?: CallOptions): Promise<MetadataAlbum[]> {
    const words = text.trim();
    if (words === '') return [];
    const answer = await this.#client.get(
      'release-group',
      { query: searchText(words), limit: searchLimit },
      ReleaseGroupSearchSchema,
      cacheTtl.search,
      options,
    );
    const albums = answer['release-groups'].flatMap((group) => albumOf(group) ?? []);
    if (year === undefined) return albums;
    // Stable, so MusicBrainz's order holds within each part.
    return [
      ...albums.filter((album) => album.title.year === year),
      ...albums.filter((album) => album.title.year !== year),
    ];
  }

  /** Artists, best match first. */
  async searchArtists(text: string, options?: CallOptions): Promise<MetadataArtist[]> {
    const words = text.trim();
    if (words === '') return [];
    const answer = await this.#client.get(
      'artist',
      { query: searchText(words), limit: searchLimit },
      ArtistSearchSchema,
      cacheTtl.search,
      options,
    );
    return answer.artists.flatMap((artist) => artistOf(artist) ?? []);
  }

  /**
   * Songs by title, artist or both, best match first, each once with the albums it is on. Live
   * bootlegs outnumber the real releases of a known song, so official ones are asked for first.
   */
  async searchTracks(text: string, options?: CallOptions): Promise<MetadataTrackMatch[]> {
    if (text.trim() === '') return [];
    const query = recordingQuery(text);
    for (const asked of [`+status:official ${query}`, query]) {
      const answer = await this.#client.get(
        'recording',
        { query: asked, limit: recordingLimit },
        RecordingSearchSchema,
        cacheTtl.search,
        options,
      );
      const found = trackMatchesOf(answer.recordings, text);
      if (found.length > 0) return found.slice(0, searchLimit);
    }
    return [];
  }

  /** An album by its release group id, with its cover. */
  async get(ref: MetadataRef, options?: CallOptions): Promise<MetadataTitle | undefined> {
    const id = releaseGroupId(ref);
    if (id === undefined) return undefined;
    return (await this.album(id, options))?.title;
  }

  /** An album by its release group id, with its artist, and its cover when the archive answers. */
  async album(id: string, options?: CallOptions): Promise<MetadataAlbum | undefined> {
    if (!isMbid(id)) return undefined;
    const group = await unlessMissing(
      this.#client.get(
        `release-group/${id}`,
        { inc: 'artist-credits' },
        ReleaseGroupSchema,
        cacheTtl.lookup,
        options,
      ),
    );
    if (!group) return undefined;
    // An album is still worth having when the Cover Art Archive is down.
    const posterUrl = await this.coverArt(id, options).catch((error: unknown) => {
      options?.signal?.throwIfAborted();
      if (error instanceof PluginError) return undefined;
      throw error;
    });
    return albumOf(group, posterUrl);
  }

  /**
   * The front cover of an album, by its release group id, from the Cover Art Archive. Undefined
   * when it has none.
   */
  async coverArt(id: string, options?: CallOptions): Promise<string | undefined> {
    if (!isMbid(id)) return undefined;
    const art = await this.#client.coverArt(`release-group/${id}`, cacheTtl.coverArt, options);
    return posterOf(art);
  }

  /** An artist by id. */
  async artist(id: string, options?: CallOptions): Promise<MetadataArtist | undefined> {
    if (!isMbid(id)) return undefined;
    const answer = await unlessMissing(
      this.#client.get(`artist/${id}`, {}, ArtistSchema, cacheTtl.lookup, options),
    );
    return answer ? artistOf(answer) : undefined;
  }

  /**
   * An artist's albums, oldest first. Studio albums and EPs unless the filter says otherwise, as an
   * artist can have hundreds of bootleg live albums.
   */
  async artistAlbums(
    id: string,
    filter: MetadataAlbumsFilter = {},
    options?: CallOptions,
  ): Promise<MetadataAlbum[]> {
    if (!isMbid(id)) return [];
    const types = filter.types?.length ? filter.types : ['album', 'ep'];
    const groups = await this.#pages(options, async (offset) => {
      const answer = await this.#client.get(
        'release-group',
        { artist: id, type: [...types].sort().join('|'), limit: pageSize, offset },
        ReleaseGroupBrowseSchema,
        cacheTtl.lookup,
        options,
      );
      return { items: answer['release-groups'], total: answer['release-group-count'] };
    });
    return groups
      .flatMap((group) => albumOf(group) ?? [])
      .filter((album) => filter.includeSecondary || album.secondaryTypes.length === 0)
      .sort(
        (left, right) =>
          (left.title.year ?? Infinity) - (right.title.year ?? Infinity) ||
          left.title.title.localeCompare(right.title.title),
      );
  }

  /** An album's editions, by its release group id. Empty when there is no such album. */
  async releases(id: string, options?: CallOptions): Promise<MetadataAlbumEdition[]> {
    if (!isMbid(id)) return [];
    const releases = await this.#pages(options, async (offset) => {
      const answer = await this.#client.get(
        'release',
        { 'release-group': id, inc: 'media', limit: pageSize, offset },
        ReleaseBrowseSchema,
        cacheTtl.lookup,
        options,
      );
      return { items: answer.releases, total: answer['release-count'] };
    });
    return releases.map(releaseOf);
  }

  /** One edition with its track list, by its release id. */
  async release(
    id: string,
    options?: CallOptions,
  ): Promise<MetadataAlbumEditionDetails | undefined> {
    if (!isMbid(id)) return undefined;
    const answer = await unlessMissing(
      this.#client.get(
        `release/${id}`,
        { inc: 'recordings+artist-credits' },
        ReleaseSchema,
        cacheTtl.lookup,
        options,
      ),
    );
    return answer ? releaseDetailsOf(answer) : undefined;
  }

  /**
   * The album's tracks, from the edition that stands for it: an official one with the usual
   * number of tracks, on the fewest discs, released first. Undefined when it has no editions.
   */
  async getChildren(
    ref: MetadataRef,
    options?: CallOptions,
  ): Promise<MetadataChildren | undefined> {
    const id = releaseGroupId(ref);
    if (id === undefined) return undefined;
    const main = mainRelease(await this.releases(id, options));
    if (!main) return undefined;
    const details = await this.release(main.id, options);
    if (!details) return undefined;
    return { kind: 'tracks', tracks: metadataTracks(details.tracks) };
  }

  /** MusicBrainz has no charts or recommendations. */
  discover(): Promise<DiscoverRow[]> {
    return Promise.resolve([]);
  }

  /** Every page of a browse, up to `maxPages`. Empty when what it browses doesn't exist. */
  async #pages<T>(
    options: CallOptions | undefined,
    page: (offset: number) => Promise<{ items: T[]; total: number | null | undefined }>,
  ): Promise<T[]> {
    const all: T[] = [];
    for (let index = 0; index < maxPages; index++) {
      options?.signal?.throwIfAborted();
      const found = await unlessMissing(page(all.length));
      if (!found) return [];
      all.push(...found.items);
      if (found.items.length < pageSize || (found.total ?? 0) <= all.length) break;
    }
    return all;
  }
}
