import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DiscoverRow,
  MediaType,
  MetadataChildren,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
} from '@arrhub/contracts';
import { IgdbClient } from './client.js';
import type { IgdbClientOptions } from './client.js';
import { defaultImageUrl, gameTitle, gameTitles, platformsOf, releaseDatesOf } from './map.js';
import type { IgdbPlatform, IgdbReleaseDate } from './map.js';
import { GamesSchema } from './schemas.js';
import type { IgdbGameAnswer } from './schemas.js';

const hour = 60 * 60;
/** How long each kind of answer is cached, in seconds. */
export const cacheTtl = {
  search: 24 * hour,
  game: 24 * hour,
};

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

/** A game, with the platforms it is on and when it came out on each, in each region. */
export interface IgdbGame {
  title: MetadataTitle;
  platforms: IgdbPlatform[];
  /** Earliest first. Dates IGDB doesn't know yet come last. */
  releaseDates: IgdbReleaseDate[];
}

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

export interface IgdbOptions extends IgdbClientOptions {
  /** Where IGDB's images are. `https://images.igdb.com/igdb/image/upload/` unless given. */
  imageUrl?: string;
}

/**
 * Games from IGDB, which signs in through Twitch. It answers for `game` only, by IGDB id. Games have
 * no children and no Discover rows yet. `game` adds platforms and release dates per platform and
 * region, which `MetadataTitle` has no place for.
 */
export class IgdbMetadataProvider implements MetadataProvider {
  readonly id = 'igdb';
  readonly #client: IgdbClient;
  readonly #imageUrl: string;

  constructor(options: IgdbOptions) {
    this.#client = new IgdbClient(options);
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
  async game(ref: MetadataRef, options?: CallOptions): Promise<IgdbGame | undefined> {
    const id = igdbId(ref);
    if (id === undefined) return undefined;
    const body = `fields ${gameFields}; where id = ${id}; limit 1;`;
    const games = await this.#client.query('games', body, GamesSchema, cacheTtl.game, options);
    const game: IgdbGameAnswer | undefined = games[0];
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
}
