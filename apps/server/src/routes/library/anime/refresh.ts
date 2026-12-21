import type { CallOptions, Episode, MetadataProvider, Title } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { animeNumbering, fetchAnimeEpisodes, lookUpAnime } from '@arrhub/media-anime';
import type { AnimeEpisodes, AnimeMapping } from '@arrhub/media-anime';
import { seasonsToStore } from '@arrhub/media-series';
import type { EpisodeInput } from '@arrhub/media-series';

const key = (episode: Pick<Episode, 'seasonNumber' | 'episodeNumber'>) =>
  `${String(episode.seasonNumber)}x${String(episode.episodeNumber)}`;

/**
 * Moves each stored episode whose numbers changed to its new ones, as when the community mapping
 * renumbers an anime that was numbered by its prequels. An episode is known by its absolute
 * number, which names the same AniList episode before and after. Moving the row keeps its id, so
 * its files and monitored flag go with it. A stored episode whose new place already has a row of
 * its own, left by an earlier refresh, gives that row its files and goes. Files on disk keep their
 * names.
 */
function moveRenumbered(database: Database, anime: Title, planned: readonly EpisodeInput[]): void {
  const byAbsolute = new Map<number, EpisodeInput | undefined>();
  for (const episode of planned) {
    const { absoluteNumber } = episode;
    if (absoluteNumber === undefined) continue;
    // An absolute number given twice names no one episode.
    byAbsolute.set(absoluteNumber, byAbsolute.has(absoluteNumber) ? undefined : episode);
  }
  const stored = database.episodes.listByTitle(anime.id);
  const at = new Map(stored.map((episode) => [key(episode), episode]));
  let moves = stored.flatMap((episode) => {
    const target =
      episode.absoluteNumber === undefined ? undefined : byAbsolute.get(episode.absoluteNumber);
    return target && key(target) !== key(episode) ? [{ episode, target }] : [];
  });
  const files = database.files.listByTitle(anime.id);

  // A row in the way may move first, as when a whole season moves up by a few episodes.
  for (let moved = true; moved && moves.length > 0;) {
    moved = false;
    moves = moves.filter(({ episode, target }) => {
      const there = at.get(key(target));
      if (there && there.absoluteNumber !== episode.absoluteNumber) return true;
      if (there) {
        for (const file of files) {
          if (!file.episodeIds.includes(episode.id)) continue;
          const episodeIds = [
            ...new Set(file.episodeIds.map((id) => (id === episode.id ? there.id : id))),
          ];
          database.files.update(file.id, { episodeIds });
          file.episodeIds = episodeIds;
        }
        database.episodes.delete(episode.id);
      } else {
        database.episodes.renumber(episode.id, target);
        at.set(key(target), episode);
      }
      at.delete(key(episode));
      moved = true;
      return false;
    });
  }
}

/**
 * Stores an anime's episodes as AniList now has them, as the series refresh does for TMDB. An
 * episode whose numbers changed is moved to them when `sameAbsolute`, since its absolute number
 * then still names it. An episode AniList no longer lists is kept only while it has a file.
 */
export function storeEpisodes(
  database: Database,
  anime: Title,
  episodes: AnimeEpisodes,
  { sameAbsolute = true }: { sameAbsolute?: boolean } = {},
): void {
  database.transaction(() => {
    // Removed while AniList was asked.
    const current = database.titles.get(anime.id);
    if (!current) return;
    const plan = seasonsToStore(
      episodes,
      current.monitored,
      database.seasons.listByTitle(anime.id),
    );
    database.seasons.upsert(anime.id, plan.seasons);
    if (sameAbsolute) moveRenumbered(database, anime, plan.episodes);
    database.episodes.upsert(anime.id, plan.episodes);

    const listed = new Set(plan.episodes.map(key));
    const withFiles = new Set(database.files.listByTitle(anime.id).flatMap((f) => f.episodeIds));
    const kept = database.episodes.listByTitle(anime.id).filter((episode) => {
      if (listed.has(key(episode)) || withFiles.has(episode.id)) return true;
      database.episodes.delete(episode.id);
      return false;
    });
    const seasonsInUse = new Set([
      ...plan.seasons.map((season) => season.seasonNumber),
      ...kept.map((episode) => episode.seasonNumber),
    ]);
    for (const season of database.seasons.listByTitle(anime.id)) {
      if (!seasonsInUse.has(season.seasonNumber)) database.seasons.delete(season.id);
    }
  });
}

/**
 * Brings an anime's episodes in line with AniList, numbered again by the community mapping, or
 * from its prequels without one, since a prequel still airing or a new mapping changes them. Does
 * nothing when AniList has no episodes for it. Stored episodes move to their new numbers, with their
 * files. Also keeps whether it is a film, which decides its part of the library.
 */
export async function refreshAnime(
  database: Database,
  metadata: MetadataProvider,
  anime: Title,
  options?: CallOptions,
  mapping?: AnimeMapping,
): Promise<void> {
  const found = await lookUpAnime(metadata, anime.externalIds, options);
  if (!found) return;
  if (found.format !== undefined && found.format !== anime.format) {
    database.titles.update(anime.id, { format: found.format });
  }
  const numbering = await animeNumbering(metadata, found, options, mapping);
  const episodes = await fetchAnimeEpisodes(metadata, found, numbering, options);
  // An entry the mapping numbers absolutely takes its absolute numbers from the mapping, not from
  // its prequels, so they may name other episodes than before. Only a first entry is sure.
  const sameAbsolute =
    numbering.mapped?.defaultSeason !== 'absolute' ||
    (numbering.offset === 0 && !found.relations?.some(({ relation }) => relation === 'prequel'));
  if (episodes) storeEpisodes(database, anime, episodes, { sameAbsolute });
}
