// What a monitored title still needs, from its episodes and files alone, so it works the same for
// every media type.
import type { Episode, LibraryItem, MediaFile, SearchTarget } from '@arrhub/contracts';

/** Whether an episode has aired by `today`, an ISO date. One with no date hasn't. */
const aired = (episode: Episode, today: string) =>
  episode.airDate !== undefined && episode.airDate <= today;

/**
 * The searches a title needs: the title itself when it has no episodes and no file. Otherwise each
 * season whose aired episodes are all missing, once the whole season has aired, and each other
 * missing aired episode on its own. Unmonitored titles and episodes need nothing.
 */
export const wantedTargets = (
  item: LibraryItem,
  files: readonly Pick<MediaFile, 'episodeIds'>[],
  today: string,
): SearchTarget[] => {
  const { title, episodes } = item;
  if (!title.monitored) return [];
  if (episodes.length === 0) return files.length === 0 ? [{ titleId: title.id }] : [];

  const have = new Set(files.flatMap(({ episodeIds }) => episodeIds));
  const missing = episodes.filter((e) => e.monitored && aired(e, today) && !have.has(e.id));
  const targets: SearchTarget[] = [];
  const seasons = [...new Set(missing.map(({ seasonNumber }) => seasonNumber))];
  for (const seasonNumber of seasons) {
    const season = episodes.filter((e) => e.seasonNumber === seasonNumber);
    const wanted = missing.filter((e) => e.seasonNumber === seasonNumber);
    const seasonId = season[0]?.seasonId;
    const whole =
      seasonId !== undefined &&
      season.every((e) => e.seasonId === seasonId && aired(e, today)) &&
      wanted.length === season.filter((e) => e.monitored).length &&
      wanted.length > 1;
    if (whole) targets.push({ titleId: title.id, seasonId });
    else targets.push(...wanted.map((e) => ({ titleId: title.id, episodeId: e.id })));
  }
  return targets;
};
