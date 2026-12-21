import type { AnimeListEntry } from './anime-lists.js';
import type { AniListLink } from './fribb.js';

/** An AniList entry's place at TVDB: its AniDB entry as Anime-Lists maps it. */
export interface MappedAnime extends AnimeListEntry {
  anilistId: number;
}

/** A TVDB episode, numbered within its season. */
export interface TvdbEpisode {
  seasonNumber: number;
  episodeNumber: number;
}

/** Where one of an AniList entry's own episodes sits at TVDB. */
export type TvdbNumber = TvdbEpisode | { absoluteNumber: number };

/** An AniList episode placed for the library: TVDB's season and episode, and the absolute number. */
export interface PlacedEpisode extends TvdbEpisode {
  absoluteNumber: number;
}

/**
 * The community mapping, joined: each AniList entry with an AniDB entry that Anime-Lists places at
 * TVDB. Built from Anime-Lists' entries and Fribb's links from AniList to AniDB.
 */
export class AnimeMapping {
  readonly #byAniList: ReadonlyMap<number, MappedAnime>;

  constructor(anime: readonly MappedAnime[]) {
    this.#byAniList = new Map(anime.map((entry) => [entry.anilistId, entry]));
  }

  /**
   * Joins the two lists. An AniList entry whose AniDB entry Anime-Lists doesn't have uses the
   * season and offset Fribb copied from Anime-Lists, when it has them.
   */
  static join(entries: readonly AnimeListEntry[], links: readonly AniListLink[]): AnimeMapping {
    const byAnidb = new Map(entries.map((entry) => [entry.anidbId, entry]));
    const anime = links.flatMap((link): MappedAnime[] => {
      const entry = byAnidb.get(link.anidbId);
      if (entry) return [{ anilistId: link.anilistId, ...entry }];
      if (link.tvdbId === undefined || link.tvdbSeason === undefined) return [];
      return [
        {
          anilistId: link.anilistId,
          anidbId: link.anidbId,
          tvdbId: link.tvdbId,
          defaultSeason: link.tvdbSeason,
          episodeOffset: link.tvdbOffset ?? 0,
          mappings: [],
        },
      ];
    });
    return new AnimeMapping(anime);
  }

  get size(): number {
    return this.#byAniList.size;
  }

  /** The AniList entry's mapping. Undefined when the lists don't place it at TVDB. */
  forAniList(anilistId: string | number | undefined): MappedAnime | undefined {
    const id = Number(anilistId);
    return Number.isSafeInteger(id) ? this.#byAniList.get(id) : undefined;
  }

  /** Every entry, for the cache file. */
  entries(): MappedAnime[] {
    return [...this.#byAniList.values()];
  }
}

const inRange = (mapping: MappedAnime['mappings'][number], episode: number) =>
  mapping.start !== undefined &&
  episode >= mapping.start &&
  (mapping.end === undefined || episode <= mapping.end);

/**
 * Where an AniList entry's own episode sits at TVDB: by a mapping that names it, else by a range
 * that holds it, else by the entry's season and offset. An entry in TVDB's absolute order gives
 * an absolute number. An empty list when the mapping says TVDB has no such episode. One episode
 * can be two at TVDB, when TVDB splits it.
 */
export function toTvdb(anime: MappedAnime, episode: number): TvdbNumber[] {
  for (const mapping of anime.mappings) {
    const targets = mapping.episodes[episode];
    if (targets) {
      return targets.map((episodeNumber) => ({ seasonNumber: mapping.tvdbSeason, episodeNumber }));
    }
  }
  const range = anime.mappings.find((mapping) => inRange(mapping, episode));
  if (range) {
    const episodeNumber = episode + range.offset;
    return episodeNumber > 0 ? [{ seasonNumber: range.tvdbSeason, episodeNumber }] : [];
  }
  const number = episode + anime.episodeOffset;
  if (number < 1) return [];
  return anime.defaultSeason === 'absolute'
    ? [{ absoluteNumber: number }]
    : [{ seasonNumber: anime.defaultSeason, episodeNumber: number }];
}

const isEpisode = (number: TvdbNumber): number is TvdbEpisode => 'seasonNumber' in number;

/**
 * The AniList entry's own episode that is this TVDB episode: the reverse of `toTvdb`. Undefined
 * when the entry has no episode there.
 */
export function fromTvdb(
  anime: MappedAnime,
  seasonNumber: number,
  episodeNumber: number,
): number | undefined {
  const candidates = [
    ...anime.mappings.flatMap((mapping) =>
      mapping.tvdbSeason !== seasonNumber
        ? []
        : [
            ...Object.entries(mapping.episodes)
              .filter(([, targets]) => targets.includes(episodeNumber))
              .map(([episode]) => Number(episode)),
            ...(mapping.start === undefined ? [] : [episodeNumber - mapping.offset]),
          ],
    ),
    ...(anime.defaultSeason === seasonNumber ? [episodeNumber - anime.episodeOffset] : []),
  ];
  return candidates.find(
    (episode) =>
      episode > 0 &&
      toTvdb(anime, episode).some(
        (number) =>
          isEpisode(number) &&
          number.seasonNumber === seasonNumber &&
          number.episodeNumber === episodeNumber,
      ),
  );
}

/**
 * An AniList entry's episodes placed at TVDB, with absolute numbers. An entry in TVDB's absolute
 * order numbers its episodes from its offset, and keeps an episode no mapping gives a season in
 * season 1, numbered absolutely. Any other entry's absolute numbers follow `absoluteOffset`, the
 * episodes before it, which the lists don't give. An episode with no place at TVDB keeps the
 * entry's own season and number, unless an episode the mapping placed is already there.
 */
export function placeEpisodes(
  anime: MappedAnime,
  episodes: readonly number[],
  absoluteOffset: number,
): Map<number, PlacedEpisode> {
  const absolute = (episode: number) =>
    anime.defaultSeason === 'absolute' ? episode + anime.episodeOffset : episode + absoluteOffset;
  const fallback = (episode: number): TvdbEpisode =>
    anime.defaultSeason === 'absolute'
      ? { seasonNumber: 1, episodeNumber: absolute(episode) }
      : { seasonNumber: anime.defaultSeason, episodeNumber: episode + anime.episodeOffset };

  const placed = new Map<number, PlacedEpisode>();
  const taken = new Set<string>();
  const key = ({ seasonNumber, episodeNumber }: TvdbEpisode) =>
    `${String(seasonNumber)}x${String(episodeNumber)}`;
  const unplaced: number[] = [];
  for (const episode of episodes) {
    const [first] = toTvdb(anime, episode);
    const at = first === undefined ? undefined : isEpisode(first) ? first : fallback(episode);
    if (at === undefined || at.episodeNumber < 1 || taken.has(key(at))) {
      unplaced.push(episode);
      continue;
    }
    taken.add(key(at));
    placed.set(episode, { ...at, absoluteNumber: absolute(episode) });
  }
  for (const episode of unplaced) {
    const at = fallback(episode);
    if (at.episodeNumber < 1 || taken.has(key(at))) continue;
    taken.add(key(at));
    placed.set(episode, { ...at, absoluteNumber: absolute(episode) });
  }
  return placed;
}

/** The AniList entry's own episode with this absolute number, from the same numbering. */
export function fromAbsolute(
  anime: MappedAnime,
  absoluteNumber: number,
  absoluteOffset: number,
): number | undefined {
  const episode =
    absoluteNumber - (anime.defaultSeason === 'absolute' ? anime.episodeOffset : absoluteOffset);
  return episode > 0 ? episode : undefined;
}
