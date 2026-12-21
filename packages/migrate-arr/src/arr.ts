import { z } from 'zod';

// The parts of Radarr's and Sonarr's v3 API, and Prowlarr's v1 API, that the import reads. Fields
// it doesn't use are let through and ignored.

const id = z.number().int();
const text = z.string();

export const SystemStatusSchema = z.looseObject({ appName: text.optional(), version: text });

const QualitySchema = z.looseObject({ id, name: text });

/** A quality, or a group of them, in a quality profile. Lowest first. */
export interface ProfileItem {
  id?: number | undefined;
  name?: string | undefined;
  quality?: z.infer<typeof QualitySchema> | undefined;
  items: ProfileItem[];
  allowed: boolean;
}
const ProfileItemSchema: z.ZodType<ProfileItem> = z.lazy(() =>
  z.looseObject({
    id: id.optional(),
    name: text.optional(),
    quality: QualitySchema.optional(),
    items: z.array(ProfileItemSchema).default([]),
    allowed: z.boolean(),
  }),
);

export const QualityProfileSchema = z.looseObject({
  id,
  name: text,
  upgradeAllowed: z.boolean().default(false),
  cutoff: id,
  items: z.array(ProfileItemSchema),
  formatItems: z
    .array(z.looseObject({ format: id, name: text.optional(), score: z.number() }))
    .default([]),
});
export type ArrQualityProfile = z.infer<typeof QualityProfileSchema>;

/** Sizes are in MB per minute, as in V2. A missing or 0 maximum is no limit. */
export const QualityDefinitionSchema = z.looseObject({
  quality: QualitySchema,
  minSize: z.number().nullish(),
  maxSize: z.number().nullish(),
  preferredSize: z.number().nullish(),
});
export type ArrQualityDefinition = z.infer<typeof QualityDefinitionSchema>;

export const RootFolderSchema = z.looseObject({ id, path: text });

export const CustomFormatSchema = z.looseObject({ id, name: text });
export type ArrCustomFormat = z.infer<typeof CustomFormatSchema>;

const LanguageSchema = z.looseObject({ id, name: text });

const FileQualitySchema = z.looseObject({ quality: QualitySchema }).optional();

export const MovieFileSchema = z.looseObject({
  path: text,
  size: z.number().min(0),
  quality: FileQualitySchema,
  releaseGroup: text.nullish(),
});

export const MovieSchema = z.looseObject({
  id,
  title: text,
  year: z.number().int().optional(),
  tmdbId: z.number().int().optional(),
  imdbId: text.nullish(),
  monitored: z.boolean(),
  qualityProfileId: id,
  path: text.optional(),
  rootFolderPath: text.nullish(),
  hasFile: z.boolean().optional(),
  movieFile: MovieFileSchema.optional(),
  originalLanguage: LanguageSchema.optional(),
});
export type ArrMovie = z.infer<typeof MovieSchema>;

export const SeriesSchema = z.looseObject({
  id,
  title: text,
  year: z.number().int().optional(),
  tvdbId: z.number().int().optional(),
  tmdbId: z.number().int().optional(),
  imdbId: text.nullish(),
  monitored: z.boolean(),
  qualityProfileId: id,
  seriesType: text.optional(),
  path: text.optional(),
  rootFolderPath: text.nullish(),
  seasons: z.array(z.looseObject({ seasonNumber: z.number().int(), monitored: z.boolean() })),
  statistics: z.looseObject({ episodeFileCount: z.number().int().optional() }).optional(),
  originalLanguage: LanguageSchema.optional(),
});
export type ArrSeries = z.infer<typeof SeriesSchema>;

export const EpisodeFileSchema = z.looseObject({
  id,
  path: text,
  size: z.number().min(0),
  quality: FileQualitySchema,
  releaseGroup: text.nullish(),
});

export const EpisodeSchema = z.looseObject({
  seasonNumber: z.number().int(),
  episodeNumber: z.number().int(),
  episodeFileId: id.optional(),
});

export const IndexerSchema = z.looseObject({
  id,
  name: text,
  definitionName: text.optional(),
  enable: z.boolean(),
  privacy: text.optional(),
  protocol: text.optional(),
  priority: z.number().int().optional(),
  fields: z.array(z.looseObject({ name: text, value: z.unknown().optional() })).default([]),
});
export type ArrIndexer = z.infer<typeof IndexerSchema>;
