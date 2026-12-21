import { z } from 'zod';
import {
  EpisodeSchema,
  NonEmptyStringSchema,
  SeasonSchema,
  TitleSchema,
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
  alternativeTitles: true,
  posterUrl: true,
  backdropUrl: true,
});

/** A title as a provider describes it, which may not be in the library. */
export const MetadataTitleSchema = catalogueFields.extend({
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

/*
 * Details and people, for the Discover detail and person views. Display only: what TMDB gives
 * here must never reach a model, so no MCP tool or chat tool may call for it.
 */

/** A provider's own id for a person, such as TMDB's 31 or AniList's staff 95185. */
const personId = z.string().regex(/^[1-9]\d{0,9}$/);

/** An actor in a film or series, with the part they play. */
export const MetadataCastMemberSchema = z.strictObject({
  personId,
  name: NonEmptyStringSchema,
  character: NonEmptyStringSchema.optional(),
  /** The provider's address of their photo. */
  photoUrl: z.url().optional(),
});
export type MetadataCastMember = z.infer<typeof MetadataCastMemberSchema>;

export const VoiceLanguageSchema = z.enum(['japanese', 'english']);
export type VoiceLanguage = z.infer<typeof VoiceLanguageSchema>;

/** An anime's character, with who voices them in Japanese and English. */
export const MetadataCharacterSchema = z.strictObject({
  name: NonEmptyStringSchema,
  role: z.enum(['main', 'supporting', 'background']).optional(),
  photoUrl: z.url().optional(),
  voiceActors: z.array(
    z.strictObject({
      personId,
      name: NonEmptyStringSchema,
      language: VoiceLanguageSchema,
      photoUrl: z.url().optional(),
    }),
  ),
});
export type MetadataCharacter = z.infer<typeof MetadataCharacterSchema>;

/** A title with what its detail view shows beyond the title itself. */
export const MetadataDetailsSchema = z.strictObject({
  title: MetadataTitleSchema,
  genres: z.array(NonEmptyStringSchema),
  /** Out of 10. */
  rating: z.number().min(0).max(10).optional(),
  seasonCount: z.number().int().min(0).optional(),
  /** Best billed first. Empty for anime, which have `characters`. */
  cast: z.array(MetadataCastMemberSchema),
  /** Main characters first. Empty unless the provider has them, as AniList does. */
  characters: z.array(MetadataCharacterSchema),
  /** Titles like this one, best first. */
  recommendations: z.array(MetadataTitleSchema),
});
export type MetadataDetails = z.infer<typeof MetadataDetailsSchema>;

/** A title a person was in, or worked on. */
export const MetadataPersonCreditSchema = z.strictObject({
  title: MetadataTitleSchema,
  /** The character, or the job, such as Director. */
  role: NonEmptyStringSchema.optional(),
  /** One of the titles they are best known for. */
  knownFor: z.boolean(),
});
export type MetadataPersonCredit = z.infer<typeof MetadataPersonCreditSchema>;

export const MetadataPersonSchema = z.strictObject({
  personId,
  name: NonEmptyStringSchema,
  biography: NonEmptyStringSchema.optional(),
  photoUrl: z.url().optional(),
  birthday: z.iso.date().optional(),
  /** What they mostly do, such as Acting or Directing. */
  department: NonEmptyStringSchema.optional(),
  /** Known-for first, then the newest first. Each title once. */
  credits: z.array(MetadataPersonCreditSchema),
});
export type MetadataPerson = z.infer<typeof MetadataPersonSchema>;

/** A provider that can describe a title in full, and the people in it. */
export interface MetadataDescriber {
  /** Nothing when the title doesn't exist, or the provider can't look up that kind of id. */
  details(ref: MetadataRef, options?: CallOptions): Promise<MetadataDetails | undefined>;
  /** By the provider's own person id. Nothing when there is no such person. */
  person(personId: string, options?: CallOptions): Promise<MetadataPerson | undefined>;
}

export const canDescribe = (value: unknown): value is MetadataDescriber =>
  typeof value === 'object' &&
  value !== null &&
  'details' in value &&
  typeof value.details === 'function' &&
  'person' in value &&
  typeof value.person === 'function';
