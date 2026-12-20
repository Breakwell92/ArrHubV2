import { z } from 'zod';
import {
  EpisodeSchema,
  NonEmptyStringSchema,
  SeasonSchema,
  TitleSchema,
  UrlSchema,
  type ExternalIds,
  type MediaType,
  type Title,
} from '../domain/index.js';
import type { CallOptions } from './common.js';

export type MetadataSource = keyof ExternalIds;

/** The media type is part of the reference because TMDB numbers films and TV separately. */
export interface MetadataRef {
  mediaType: MediaType;
  source: MetadataSource;
  id: string;
}

const catalogueFields = TitleSchema.pick({
  mediaType: true,
  title: true,
  originalTitle: true,
  year: true,
  releaseDate: true,
  runtimeMinutes: true,
  originalLanguage: true,
  overview: true,
  externalIds: true,
});

/** A title as a provider describes it, which may not be in the library. */
export const MetadataTitleSchema = catalogueFields.extend({
  // Includes romaji, English and synonym titles for anime.
  alternativeTitles: z.array(NonEmptyStringSchema),
  posterUrl: UrlSchema.optional(),
  backdropUrl: UrlSchema.optional(),
  format: z.enum(['tv', 'movie', 'ova', 'ona', 'special']).optional(),
  episodeCount: z.number().int().min(0).optional(),
  studios: z.array(NonEmptyStringSchema).optional(),
  relations: z
    .array(
      catalogueFields
        .pick({ title: true, externalIds: true })
        .extend({ relation: z.enum(['prequel', 'sequel']) }),
    )
    .optional(),
});
export type MetadataTitle = z.infer<typeof MetadataTitleSchema>;

export const MetadataSeasonSchema = SeasonSchema.pick({
  seasonNumber: true,
  name: true,
  airDate: true,
  overview: true,
});
export type MetadataSeason = z.infer<typeof MetadataSeasonSchema>;

export const MetadataEpisodeSchema = EpisodeSchema.pick({
  seasonNumber: true,
  episodeNumber: true,
  absoluteNumber: true,
  title: true,
  airDate: true,
  overview: true,
  runtimeMinutes: true,
});
export type MetadataEpisode = z.infer<typeof MetadataEpisodeSchema>;

export const MetadataTrackSchema = z.strictObject({
  discNumber: z.number().int().min(1),
  trackNumber: z.number().int().min(1),
  title: NonEmptyStringSchema,
});
export type MetadataTrack = z.infer<typeof MetadataTrackSchema>;

export const MetadataChildrenSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('episodes'),
    seasons: z.array(MetadataSeasonSchema),
    episodes: z.array(MetadataEpisodeSchema),
  }),
  z.strictObject({ kind: z.literal('tracks'), tracks: z.array(MetadataTrackSchema) }),
]);
export type MetadataChildren = z.infer<typeof MetadataChildrenSchema>;

export const DiscoverRowSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['trending', 'popular', 'upcoming']),
    titles: z.array(MetadataTitleSchema),
  }),
  z.strictObject({
    kind: z.literal('because_you_have'),
    // The X in "Because you have X".
    because: NonEmptyStringSchema,
    titles: z.array(MetadataTitleSchema),
  }),
]);
export type DiscoverRow = z.infer<typeof DiscoverRowSchema>;

export interface DiscoverRequest {
  mediaType: MediaType;
  /** Library titles to base "Because you have X" rows on. */
  library: readonly Pick<Title, 'title' | 'externalIds'>[];
}

export interface MetadataProvider {
  readonly id: MetadataSource;
  /** Best match first. Results may lack details that only `get` returns. */
  search(
    query: { mediaType: MediaType; text: string; year?: number },
    options?: CallOptions,
  ): Promise<MetadataTitle[]>;
  /** Nothing when the title doesn't exist, or the provider can't look up that kind of id. */
  get(ref: MetadataRef, options?: CallOptions): Promise<MetadataTitle | undefined>;
  /** Nothing when the title doesn't exist, or has no children, as with a film. */
  getChildren(ref: MetadataRef, options?: CallOptions): Promise<MetadataChildren | undefined>;
  /** Empty when the provider has nothing to suggest. */
  discover(request: DiscoverRequest, options?: CallOptions): Promise<DiscoverRow[]>;
}
