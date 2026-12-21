import type { AnimeMapping, MappedAnime } from '../mapping/mapping.js';

/** Where an AniList entry sits among the cours of its TVDB season, by the community mapping. */
export interface CourPlace {
  /** 1 for the season's first entry, 2 for the one after it, and so on. */
  cour: number;
  /** Entries in the season. One entry can hold several cours, when it is the only one. */
  cours: number;
  /** No other season of the TVDB series has a cour with the same number. */
  onlyCourWithNumber: boolean;
}

interface SeriesIndex {
  /** Each TVDB series' AniDB entries in a regular season, one per AniDB id. */
  byTvdb: Map<number, MappedAnime[]>;
}

// The mapping is replaced, never changed, when it is refreshed, so each copy is indexed once.
const indexes = new WeakMap<AnimeMapping, SeriesIndex>();

const index = (mapping: AnimeMapping): SeriesIndex => {
  const known = indexes.get(mapping);
  if (known) return known;
  const byTvdb = new Map<number, MappedAnime[]>();
  const seen = new Set<number>();
  for (const entry of mapping.entries()) {
    // Season 0 is TVDB's specials, which are not cours. AniList can split one AniDB entry.
    if (entry.defaultSeason === 0 || seen.has(entry.anidbId)) continue;
    seen.add(entry.anidbId);
    const list = byTvdb.get(entry.tvdbId) ?? [];
    list.push(entry);
    byTvdb.set(entry.tvdbId, list);
  }
  const built = { byTvdb };
  indexes.set(mapping, built);
  return built;
};

/** The entries in the same TVDB series, the entry itself included. */
const series = (mapping: AnimeMapping, mapped: MappedAnime) =>
  index(mapping).byTvdb.get(mapped.tvdbId) ?? [];

/**
 * Whether the entry comes after another in its TVDB series: a later season, or a later cour of the
 * same season. A long run that TVDB numbers absolutely comes before every season, as Bleach comes
 * before its Thousand-Year Blood War.
 */
export function isLaterEntry(mapping: AnimeMapping, mapped: MappedAnime): boolean {
  const { defaultSeason: season, episodeOffset: offset } = mapped;
  if (season === 'absolute' || season === 0) return false;
  return series(mapping, mapped).some(
    (other) =>
      other.anidbId !== mapped.anidbId &&
      (other.defaultSeason === 'absolute' ||
        other.defaultSeason < season ||
        (other.defaultSeason === season && other.episodeOffset < offset)),
  );
}

/** The cours of each regular season, in order. */
const coursBySeason = (entries: readonly MappedAnime[]) => {
  const seasons = new Map<number, MappedAnime[]>();
  for (const entry of entries) {
    if (entry.defaultSeason === 'absolute') continue;
    seasons.set(entry.defaultSeason, [...(seasons.get(entry.defaultSeason) ?? []), entry]);
  }
  for (const cours of seasons.values()) cours.sort((a, b) => a.episodeOffset - b.episodeOffset);
  return seasons;
};

/**
 * Which cour of its TVDB season the entry is. Undefined for an entry TVDB numbers absolutely,
 * which has no seasons to split.
 */
export function courOf(mapping: AnimeMapping, mapped: MappedAnime): CourPlace | undefined {
  if (mapped.defaultSeason === 'absolute') return undefined;
  const seasons = coursBySeason(series(mapping, mapped));
  const cours = seasons.get(mapped.defaultSeason) ?? [];
  const cour = cours.findIndex((entry) => entry.anidbId === mapped.anidbId) + 1;
  if (cour === 0) return undefined;
  const onlyCourWithNumber = [...seasons].every(
    ([season, others]) => season === mapped.defaultSeason || others.length < cour,
  );
  return { cour, cours: cours.length, onlyCourWithNumber };
}
