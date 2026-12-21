import type { EpisodeId, MediaFileId, SeasonId, TitleId } from '@arrhub/contracts';
import { computed, type MaybeRefOrGetter, toValue } from 'vue';
import { type RouteLocationRaw, useRouter } from 'vue-router';

/**
 * Where the screens of other tickets will be. Interactive search is DEV-339, and the player and
 * download to this device are DEV-343. If one of them chooses another address, change it here.
 */
export const screenLinks = {
  search: (target: { titleId: TitleId; seasonId?: SeasonId; episodeId?: EpisodeId }) => ({
    path: '/search',
    query: target,
  }),
  play: (fileId: MediaFileId) => `/play/${fileId}`,
  download: (fileId: MediaFileId) => `/download/${fileId}`,
  /** `name`, such as "Severance Season 2", heads the screen. */
  downloadSeason: (seasonId: SeasonId, name: string) => ({
    path: `/download/seasons/${seasonId}`,
    query: { name },
  }),
};

/**
 * Whether a route exists yet. Anything else lands on the not-found screen, so a button can show
 * that it is coming instead.
 */
export const useScreenLink = (to: MaybeRefOrGetter<RouteLocationRaw>) => {
  const router = useRouter();
  return computed(() => {
    const location = toValue(to);
    const resolved = router.resolve(location);
    const available = resolved.matched.length > 0 && !resolved.matched.some(isCatchAll);
    return { to: location, available };
  });
};

const isCatchAll = ({ path }: { path: string }) => path.includes('(.*)');
