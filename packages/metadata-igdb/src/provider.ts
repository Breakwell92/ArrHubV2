import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DiscoverRow,
  MediaType,
  MetadataCacheReader,
  MetadataChildren,
  MetadataGame,
  MetadataGameDescriber,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
} from '@arrhub/contracts';
import { IgdbClient, maxCacheSeconds } from './client.js';
import type { IgdbClientOptions, ResponseCache } from './client.js';
import { defaultImageUrl, gameTitle, gameTitles, platformsOf, releaseDatesOf } from './map.js';
import { GameSchema, GamesSchema } from './schemas.js';
import type { IgdbGameAnswer } from './schemas.js';

/**
 * How long each kind of answer is cached, in seconds: a day, the most Twitch's developer agreement
 * allows. Nothing from IGDB is kept any longer, in the cache or anywhere else.
 */
export const cacheTtl = {
  search: maxCacheSeconds,
  game: maxCacheSeconds,
};

/** IGDB answers at most 500 games a request. */
const batchSize = 500;

/** How many games a search returns. IGDB allows up to 500. */
const searchLimit = 20;
/** IGDB's theme for adult games, left out of searches as TMDB and AniList leave theirs out. */
const eroticTheme = 42;

/** Everything a game answer needs, in one request: no second round trip for platforms or dates. */
const gameFields = [
  'name',
  'summary',
  'first_release_date',
  'alternative_names.name',
  'cover.image_id',
  'themes',
  'platforms.name',
  'platforms.abbreviation',
  'release_dates.date',
  'release_dates.human',
  'release_dates.y',
  'release_dates.m',
  'release_dates.region',
  'release_dates.release_region.region',
  'release_dates.category',
  'release_dates.date_format.format',
  'release_dates.platform.name',
  'release_dates.platform.abbreviation',
].join(',');

/**
 * A search text as an Apicalypse string. Quotes and backslashes would end or escape it, and
 * nothing a person searches for needs them.
 */
const searchText = (text: string) =>
  text
    .replace(/["\\]/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);

/** The seconds of 1 January of the year, in UTC. */
const yearStart = (year: number) => Date.UTC(year, 0, 1) / 1000;

const igdbId = (ref: MetadataRef): string | undefined =>
  ref.mediaType === 'game' && ref.source === 'igdb' && /^[1-9]\d{0,9}$/.test(ref.id)
    ? ref.id
    : undefined;

/** Where one game is cached, by its IGDB id. */
const gameKey = (id: string) => `game:${id}`;

export interface IgdbOptions extends IgdbClientOptions {
  /** Where IGDB's images are. `https://images.igdb.com/igdb/image/upload/` unless given. */
  imageUrl?: string;
}

/**
 * Games from IGDB, which signs in through Twitch. It answers for `game` only, by IGDB id. Games have
 * no children and no Discover rows yet. `game` adds platforms and release dates per platform and
 * region, as `MetadataGameDescriber` asks.
 */
export class IgdbMetadataProvider
  implements MetadataProvider, MetadataGameDescriber, MetadataCacheReader
{
  readonly id = 'igdb';
  readonly #client: IgdbClient;
  readonly #cache: ResponseCache | undefined;
  readonly #imageUrl: string;

  constructor(options: IgdbOptions) {
    this.#client = new IgdbClient(options);
    this.#cache = options.cache;
    this.#imageUrl = (options.imageUrl ?? defaultImageUrl).replace(/\/*$/, '/');
  }

  /** Main games only, best match first: no editions and no adult games. */
  async search(
    query: { mediaType: MediaType; text: string; year?: number },
    options?: CallOptions,
  ): Promise<MetadataTitle[]> {
    const text = searchText(query.text);
    if (query.mediaType !== 'game' || text === '') return [];
    const where = [
      'version_parent = null',
      ...(query.year !== undefined && Number.isInteger(query.year)
        ? [
            `first_release_date >= ${String(yearStart(query.year))}`,
            `first_release_date < ${String(yearStart(query.year + 1))}`,
          ]
        : []),
    ];
    const body = `search "${text}"; fields ${gameFields}; where ${where.join(' & ')}; limit ${String(searchLimit)};`;
    const games = await this.#client.query('games', body, GamesSchema, cacheTtl.search, options);
    // Filtered here, not in the query, so that games IGDB gives no themes stay in.
    const shown = games.filter((game) => !game.themes?.includes(eroticTheme));
    return gameTitles(shown, this.#imageUrl);
  }

  async get(ref: MetadataRef, options?: CallOptions): Promise<MetadataTitle | undefined> {
    return (await this.game(ref, options))?.title;
  }

  /** Games have no seasons or tracks. */
  getChildren(): Promise<MetadataChildren | undefined> {
    return Promise.resolve(undefined);
  }

  /** IGDB has no Discover rows yet. */
  discover(): Promise<DiscoverRow[]> {
    return Promise.resolve([]);
  }

  /** A game by IGDB id, with its platforms and release dates. Nothing when IGDB has no such game. */
  async game(ref: MetadataRef, options?: CallOptions): Promise<MetadataGame | undefined> {
    const id = igdbId(ref);
    if (id === undefined) return undefined;
    const game = this.#cached(id) ?? (await this.#fetch([id], options)).get(id);
    // IGDB answers an unknown id with an empty list.
    if (!game) return undefined;
    let title: MetadataTitle;
    try {
      title = gameTitle(game, this.#imageUrl);
    } catch (error) {
      throw new PluginError('bad_response', 'IGDB sent a game without a usable name', {
        cause: error,
      });
    }
    return { title, platforms: platformsOf(game), releaseDates: releaseDatesOf(game) };
  }

  /**
   * Several games by IGDB id, as `get` gives them, those not cached in one request for each 500.
   * Unknown ids, other sources and games without a usable name are left out.
   */
  async getMany(refs: readonly MetadataRef[], options?: CallOptions): Promise<MetadataTitle[]> {
    const ids = [...new Set(refs.map(igdbId).filter((id) => id !== undefined))];
    const found = new Map(ids.flatMap((id) => this.#cachedEntry(id)));
    const fetched = await this.#fetch(
      ids.filter((id) => !found.has(id)),
      options,
    );
    return ids.flatMap((id) => {
      const game = found.get(id) ?? fetched.get(id);
      return game ? gameTitles([game], this.#imageUrl) : [];
    });
  }

  /** The game as `get` gave it within the last day, without asking IGDB. */
  cached(ref: MetadataRef): MetadataTitle | undefined {
    const id = igdbId(ref);
    const game = id === undefined ? undefined : this.#cached(id);
    return game ? gameTitles([game], this.#imageUrl)[0] : undefined;
  }

  #cached(id: string): IgdbGameAnswer | undefined {
    const value = this.#cache?.get(gameKey(id));
    if (value === undefined) return undefined;
    // An answer cached by an older version may no longer fit, and is then fetched again.
    const result = GameSchema.safeParse(value);
    return result.success && String(result.data.id) === id ? result.data : undefined;
  }

  #cachedEntry(id: string): [string, IgdbGameAnswer][] {
    const game = this.#cached(id);
    return game ? [[id, game]] : [];
  }

  /** Asks IGDB for these games, and caches each one by its id. */
  async #fetch(
    ids: readonly string[],
    options?: CallOptions,
  ): Promise<Map<string, IgdbGameAnswer>> {
    const found = new Map<string, IgdbGameAnswer>();
    for (let start = 0; start < ids.length; start += batchSize) {
      const chunk = ids.slice(start, start + batchSize);
      const where = chunk.length === 1 ? (chunk[0] ?? '') : `(${chunk.join(',')})`;
      const body = `fields ${gameFields}; where id = ${where}; limit ${String(chunk.length)};`;
      const games = await this.#client.ask('games', body, GamesSchema, options);
      for (const game of games) {
        const id = String(game.id);
        if (!chunk.includes(id)) continue;
        found.set(id, game);
        this.#cache?.set(gameKey(id), game, Math.min(cacheTtl.game, maxCacheSeconds));
      }
    }
    return found;
  }
}
