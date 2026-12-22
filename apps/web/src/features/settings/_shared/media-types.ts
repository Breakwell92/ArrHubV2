import type { MediaType } from '@arrhub/contracts';

/** The media types phase 1 sets up. Music and games come with their own tickets. */
export const settingsMediaTypes = ['film', 'series', 'anime'] as const satisfies MediaType[];
export type SettingsMediaType = (typeof settingsMediaTypes)[number];

/** The media types a quality profile can be for. Music's qualities are its own. */
export const qualityMediaTypes = [...settingsMediaTypes, 'music'] as const satisfies MediaType[];
export type QualityMediaType = (typeof qualityMediaTypes)[number];

/** The media types that have library folders: every type. */
export const folderMediaTypes = [...qualityMediaTypes, 'game'] as const satisfies MediaType[];
export type FolderMediaType = (typeof folderMediaTypes)[number];

export const mediaTypeNames: Record<FolderMediaType, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
  music: 'Music',
  game: 'Games',
};
