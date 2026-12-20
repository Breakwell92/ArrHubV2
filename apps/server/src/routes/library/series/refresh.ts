import type { CallOptions, Episode, MetadataProvider, Title } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { fetchSeasons, seasonsToStore } from '@arrhub/media-series';

const key = (episode: Pick<Episode, 'seasonNumber' | 'episodeNumber'>) =>
  `${String(episode.seasonNumber)}x${String(episode.episodeNumber)}`;

/**
 * Brings a series' seasons and episodes in line with the provider. New ones follow the series' and
 * season's monitoring; stored ones keep theirs. Episodes the provider dropped go, unless they have
 * a file, and so do seasons left with no episodes. Does nothing when the provider knows none.
 */
export async function refreshSeasons(
  database: Database,
  metadata: MetadataProvider,
  series: Title,
  options?: CallOptions,
): Promise<void> {
  const children = await fetchSeasons(metadata, series.externalIds, options);
  if (!children) return;
  database.transaction(() => {
    // Removed while TMDB was asked.
    const current = database.titles.get(series.id);
    if (!current) return;
    const plan = seasonsToStore(
      children,
      current.monitored,
      database.seasons.listByTitle(series.id),
    );
    database.seasons.upsert(series.id, plan.seasons);
    database.episodes.upsert(series.id, plan.episodes);

    const listed = new Set(plan.episodes.map(key));
    const withFiles = new Set(database.files.listByTitle(series.id).flatMap((f) => f.episodeIds));
    const kept = database.episodes.listByTitle(series.id).filter((episode) => {
      if (listed.has(key(episode)) || withFiles.has(episode.id)) return true;
      database.episodes.delete(episode.id);
      return false;
    });
    const seasonsInUse = new Set([
      ...plan.seasons.map((season) => season.seasonNumber),
      ...kept.map((episode) => episode.seasonNumber),
    ]);
    for (const season of database.seasons.listByTitle(series.id)) {
      if (!seasonsInUse.has(season.seasonNumber)) database.seasons.delete(season.id);
    }
  });
}
