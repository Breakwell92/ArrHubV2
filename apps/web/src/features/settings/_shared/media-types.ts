import type { MediaType } from '@arrhub/contracts';

/** The media types phase 1 sets up. Music and games come with their own tickets. */
export const settingsMediaTypes = ['film', 'series', 'anime'] as const satisfies MediaType[];
export type SettingsMediaType = (typeof settingsMediaTypes)[number];

export const mediaTypeNames: Record<SettingsMediaType, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
};
