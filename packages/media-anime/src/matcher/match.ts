import type {
  Episode,
  FileEntry,
  ImportFile,
  LibraryItem,
  ParsedRelease,
  ReleaseMatch,
} from '@arrhub/contracts';
import { findReleaseEpisodes, matchSeriesTitle, selectEpisodeFiles } from '@arrhub/media-series';
import { animeReleaseParser } from '@arrhub/parser';
import { placeEpisodes } from '../mapping/mapping.js';
import type { AnimeMapping, MappedAnime } from '../mapping/mapping.js';
import { courOf, isLaterEntry } from './cours.js';
import { itemTitles, partNamed, releaseTitles, startsTitle, withoutPart } from './titles.js';

type Numbers = Pick<
  ParsedRelease,
  'airDate' | 'seasons' | 'episodes' | 'absoluteEpisodes' | 'complete'
>;

/**
 * A release's numbers as the series lookup reads them, for an anime stored with its AniList entry's
 * episodes at TVDB's seasons and numbers, and absolute numbers that carry on from its prequels:
 * - `S2 - 33` and `2nd Season - 05`: absolute numbers when they are known, else numbers within
 *   that season, else the entry's own numbers placed by the mapping. A season the anime doesn't
 *   hold stays, so the lookup turns it down.
 * - `- 05` alone: an absolute number, else a number within the anime's only season, else the
 *   entry's own number placed by the mapping. Without the mapping that is the simple offset.
 * - no numbers: every episode for a complete batch, or the one episode of a film.
 *
 * `mapped` is the community mapping's place for the anime's AniList entry, when there is one.
 */
export function animeNumbers<T extends Numbers>(
  release: T,
  episodes: readonly Episode[],
  mapped?: MappedAnime,
): T {
  const { airDate, seasons, absoluteEpisodes } = release;
  if (airDate !== undefined) return release;
  const held = [...new Set(episodes.map((episode) => episode.seasonNumber))].sort((a, b) => a - b);
  const known = (number: number) => episodes.some((episode) => episode.absoluteNumber === number);
  const inSeason = (season: number, number: number) =>
    episodes.some((episode) => episode.seasonNumber === season && episode.episodeNumber === number);
  const withinSeason = (season: number): T => ({
    ...release,
    seasons: [season],
    episodes: absoluteEpisodes,
    absoluteEpisodes: [],
  });
  const [season] = seasons;

  if (absoluteEpisodes.length > 0 && release.episodes.length === 0) {
    if (season !== undefined && seasons.length === 1) {
      if (!held.includes(season)) return release;
      if (absoluteEpisodes.every(known)) return { ...release, seasons: [] };
      if (absoluteEpisodes.every((number) => inSeason(season, number))) return withinSeason(season);
      return ownNumbers(release, episodes, mapped, season) ?? withinSeason(season);
    }
    if (seasons.length > 0 || absoluteEpisodes.every(known)) return release;
    const [only] = held;
    if (only !== undefined && held.length === 1) {
      if (absoluteEpisodes.every((number) => inSeason(only, number))) return withinSeason(only);
    }
    return ownNumbers(release, episodes, mapped) ?? release;
  }

  if (seasons.length === 0 && release.episodes.length === 0 && absoluteEpisodes.length === 0) {
    const [single] = episodes;
    if (single !== undefined && episodes.length === 1) {
      return { ...release, seasons: [single.seasonNumber], episodes: [single.episodeNumber] };
    }
    if (release.complete) return { ...release, seasons: held };
  }
  return release;
}

/**
 * The release's numbers read as the AniList entry's own, as a group numbering a split cour from 1
 * does, placed by the mapping. Undefined unless each is a stored episode, in `season` if given.
 */
function ownNumbers<T extends Numbers>(
  release: T,
  episodes: readonly Episode[],
  mapped: MappedAnime | undefined,
  season?: number,
): T | undefined {
  if (!mapped) return undefined;
  const numbers = release.absoluteEpisodes;
  // Only where they sit at TVDB is needed, which the episodes before the entry don't change.
  const places = placeEpisodes(mapped, numbers, 0);
  const found = numbers.map((number) => {
    const place = places.get(number);
    return episodes.find(
      (episode) =>
        place !== undefined &&
        episode.seasonNumber === place.seasonNumber &&
        episode.episodeNumber === place.episodeNumber &&
        (season === undefined || episode.seasonNumber === season),
    );
  });
  if (!found.every((episode) => episode !== undefined)) return undefined;
  const absolute = found.map((episode) => episode.absoluteNumber);
  if (absolute.every((number) => number !== undefined)) {
    return { ...release, seasons: [], episodes: [], absoluteEpisodes: absolute };
  }
  const [first] = found;
  if (first === undefined || found.some((episode) => episode.seasonNumber !== first.seasonNumber)) {
    return undefined;
  }
  return {
    ...release,
    seasons: [first.seasonNumber],
    episodes: found.map((episode) => episode.episodeNumber),
    absoluteEpisodes: [],
  };
}

const ordinal = (number: number) => {
  const tens = number % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][number % 10] ?? 'th');
  return `${String(number)}${suffix}`;
};

/**
 * The release's titles, and for one season also the ways AniList names a sequel entry, since the
 * parser takes the season out of the title: `Title 2nd Season`, `Title Season 2`, `Title S2`.
 */
const withSeason = (release: ParsedRelease): ParsedRelease => {
  const [season] = release.seasons;
  if (season === undefined || season < 2 || release.seasons.length > 1) return release;
  const named = releaseTitles(release).flatMap((title) => [
    `${title} ${ordinal(season)} Season`,
    `${title} Season ${String(season)}`,
    `${title} S${String(season)}`,
    `${title} ${String(season)}`,
  ]);
  return { ...release, alternativeTitles: [...release.alternativeTitles, ...named] };
};

/** The community mapping's place for the library anime, by its AniList id. */
const mappedFor = (item: LibraryItem, mapping: AnimeMapping | undefined) =>
  mapping?.forAniList(item.title.externalIds.anilist);

/**
 * Whether the anime comes after another entry of the same show, so that a release may name it by
 * the show's title and a season or cour: by the mapping's TVDB places, else by the simple offset.
 */
const isLater = (item: LibraryItem, mapping?: AnimeMapping, mapped?: MappedAnime) =>
  mapping && mapped
    ? isLaterEntry(mapping, mapped)
    : item.episodes.some(
        (episode) =>
          episode.seasonNumber >= 2 ||
          (episode.absoluteNumber !== undefined && episode.absoluteNumber > episode.episodeNumber),
      );

/**
 * What the release's part says about the anime: `false` when it names another part, else whether
 * no other season of the show has a part with that number. Undefined when it names no part, or
 * the anime is its season's only entry, which can hold several cours.
 */
function partFits(
  part: number | undefined,
  item: LibraryItem,
  mapping?: AnimeMapping,
  mapped?: MappedAnime,
): { onlyOne: boolean } | false | undefined {
  if (part === undefined) return undefined;
  if (mapping && mapped) {
    const place = courOf(mapping, mapped);
    if (!place || place.cours < 2) return undefined;
    return place.cour === part && { onlyOne: place.onlyCourWithNumber };
  }
  // Without the mapping, AniList's titles name every part after the first.
  return part === (partNamed(itemTitles(item)) ?? 1) && { onlyOne: false };
}

/**
 * A release that names the anime only by the start of its title, as "Attack on Titan - S04E05"
 * names Attack on Titan's Final Season, must also say which of the show's entries it is for: a
 * season the anime holds, a part only it has, or absolute numbers it holds.
 */
function placesEntry(
  release: ParsedRelease,
  item: LibraryItem,
  part: { onlyOne: boolean } | false | undefined,
): boolean {
  const { seasons, absoluteEpisodes } = release;
  const [season] = seasons;
  if (season !== undefined && seasons.length === 1) {
    return item.episodes.some((episode) => episode.seasonNumber === season);
  }
  if (part !== false && part?.onlyOne === true) return true;
  return (
    seasons.length === 0 &&
    absoluteEpisodes.length > 0 &&
    absoluteEpisodes.every((number) =>
      item.episodes.some((episode) => episode.absoluteNumber === number),
    )
  );
}

/**
 * A release is for the anime when it names it, by any of its AniList titles, and holds episodes
 * the library knows, read with the community mapping when there is one. A later entry of a show
 * can also be named by the show's title, with a season, part or numbers that place it there. A
 * release that names another part of the anime's season is turned down. A batch matches each
 * episode it holds. Reasons name only what the release says.
 */
export function matchAnimeRelease(
  release: ParsedRelease,
  item: LibraryItem,
  mapping?: AnimeMapping,
): ReleaseMatch {
  const mapped = mappedFor(item, mapping);
  const titles = releaseTitles(release);
  // "The Final Season Part 2" is also tried as "The Final Season", which the part then checks.
  const withoutParts = titles.flatMap((title) => withoutPart(title) ?? []);
  const read = { ...release, alternativeTitles: [...release.alternativeTitles, ...withoutParts] };
  const named = matchSeriesTitle(withSeason(read), item) === undefined;
  const fromShow =
    !named &&
    isLater(item, mapping, mapped) &&
    [...titles, ...withoutParts].some((title) =>
      itemTitles(item).some((own) => startsTitle(title, own)),
    );
  // The reason names the titles as the release gives them.
  const otherTitle = () => matchSeriesTitle(release, item) ?? 'a different title';
  if (!named && !fromShow) return { matches: false, reason: otherTitle() };
  if (release.special === 'movie' && item.episodes.length > 1) {
    return { matches: false, reason: 'a film, not an episode' };
  }
  const part = partFits(release.part, item, mapping, mapped);
  if (part === false) {
    return { matches: false, reason: `a different part: ${String(release.part)}` };
  }
  if (fromShow && !placesEntry(release, item, part)) {
    return { matches: false, reason: otherTitle() };
  }
  const numbers = animeNumbers(release, item.episodes, mapped);
  const lookup = findReleaseEpisodes(numbers, item.episodes);
  return lookup.found
    ? { matches: true, episodes: lookup.episodes }
    : { matches: false, reason: lookup.reason };
}

/** Each video that names episodes of the anime, read with the anime parser and its numbering. */
export const selectAnimeFiles = (
  files: readonly FileEntry[],
  item: LibraryItem,
  mapping?: AnimeMapping,
): ImportFile[] => {
  const mapped = mappedFor(item, mapping);
  return selectEpisodeFiles(files, item, {
    parse: (name) => animeNumbers(animeReleaseParser.parse(name), item.episodes, mapped),
  });
};
