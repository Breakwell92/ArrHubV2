import type { CallOptions, Episode, MetadataProvider, Title } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { animeNumbering, fetchAnimeEpisodes, lookUpAnime } from '@arrhub/media-anime';
import type { AnimeEpisodes, AnimeMapping } from '@arrhub/media-anime';
import { seasonsToStore } from '@arrhub/media-series';

const key = (episode: Pick<Episode, 'seasonNumber' | 'episodeNumber'>) =>
  `${String(episode.seasonNumber)}x${String(episode.episodeNumber)}`;

/** Stores an anime's episodes as AniList now has them, as the series refresh does for TMDB. */
export function storeEpisodes(database: Database, anime: Title, episodes: AnimeEpisodes): void {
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
 * nothing when AniList has no episodes for it.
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
  const numbering = await animeNumbering(metadata, found, options, mapping);
  const episodes = await fetchAnimeEpisodes(metadata, found, numbering, options);
  if (episodes) storeEpisodes(database, anime, episodes);
}
