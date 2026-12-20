import { defaultSeriesNaming } from '@arrhub/media-series';
import type { SeriesNaming } from '@arrhub/media-series';

/**
 * Sonarr's default naming with its anime format, plus the absolute number as Sonarr's anime
 * preset adds it: `Frieren - S01E05 - 005 - Phantoms of the Dead WEBDL-1080p.mkv`.
 */
export const defaultAnimeNaming: SeriesNaming = {
  ...defaultSeriesNaming,
  anime:
    '{Series Title} - S{season:00}E{episode:00} - {absolute:000} - {Episode Title} {Quality Full}',
};
