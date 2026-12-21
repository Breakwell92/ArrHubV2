import { z } from 'zod';
import { IsoDateSchema, NonEmptyStringSchema, UrlSchema } from '../domain/common.js';
import { LanguageCodeSchema, UniqueLanguageCodesSchema } from '../domain/language.js';
import { MediaTypeSchema } from '../domain/media.js';
import { ParsedReleaseSchema } from '../domain/releases.js';

// What fixtures/releases/README.md explains: every label is either evidence or absent.

/** What a name says about languages without naming one. */
export const LanguageClaimSchema = z.enum([
  'dual_audio',
  'multi_audio',
  'dubbed',
  'original_audio',
  'subbed',
  'multi_subs',
  'raw',
]);
export type LanguageClaim = z.infer<typeof LanguageClaimSchema>;

/** Where the real languages of a listing were read. */
export const LanguageBasisSchema = z.enum(['description', 'file_list', 'category', 'name']);
export type LanguageBasis = z.infer<typeof LanguageBasisSchema>;

const namedLanguages = UniqueLanguageCodesSchema.refine(
  (codes) => codes.length > 0,
  'use null when the name states no language',
);

const NameLanguagesSchema = z.strictObject({
  audio: namedLanguages.nullable(),
  subtitles: namedLanguages.nullable(),
  claims: z.array(LanguageClaimSchema),
});

const ActualLanguagesSchema = z
  .strictObject({
    audio: UniqueLanguageCodesSchema.nullable(),
    subtitles: UniqueLanguageCodesSchema.nullable(),
    basis: z.array(LanguageBasisSchema).min(1),
    evidence: NonEmptyStringSchema,
    /** Set when the audio listed is there, but there may be more. */
    partial: z.literal(true).optional(),
  })
  .refine(
    (value) => value.audio !== null || value.subtitles !== null,
    'leave `actual` out when neither audio nor subtitles are known',
  );

const { shape } = ParsedReleaseSchema;

const ExpectedReleaseSchema = z
  .strictObject({
    title: shape.title.unwrap().nullable(),
    alternativeTitles: shape.alternativeTitles,
    year: shape.year.unwrap().nullable(),
    seasons: shape.seasons,
    episodes: shape.episodes,
    absoluteEpisodes: shape.absoluteEpisodes,
    airDate: shape.airDate.unwrap().nullable(),
    complete: shape.complete,
    special: shape.special.unwrap().nullable(),
    version: shape.version.unwrap().nullable(),
    quality: shape.quality.unwrap().nullable(),
    resolution: shape.resolution.unwrap().nullable(),
    source: shape.source.unwrap().nullable(),
    releaseGroup: shape.releaseGroup.unwrap().nullable(),
    edition: shape.edition.unwrap().nullable(),
    proper: shape.proper,
    repack: shape.repack,
  })
  .partial();

const UpstreamSourceSchema = z.strictObject({
  kind: z.literal('upstream'),
  project: z.enum(['Radarr', 'Sonarr']),
  commit: z.string().regex(/^[0-9a-f]{12}$/, 'expected a 12 character commit'),
  tests: z.array(z.strictObject({ file: NonEmptyStringSchema, test: NonEmptyStringSchema })).min(1),
});

const ListingSourceSchema = z.strictObject({
  kind: z.literal('listing'),
  site: z.enum(['nyaa', 'rutor', 'knaben']),
  url: UrlSchema,
  retrieved: IsoDateSchema,
});

/** Written for ArrHub after the habits of real names, with no real listing behind it. */
const InventedSourceSchema = z.strictObject({
  kind: z.literal('invented'),
  /** What real habit the case follows. */
  pattern: NonEmptyStringSchema,
});

export const ReleaseCaseSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'expected a lower case id'),
    mediaType: MediaTypeSchema.extract(['film', 'series', 'anime', 'game']),
    name: NonEmptyStringSchema,
    /** A missing key is not labelled. `null` or `[]` means the name has none. */
    expected: ExpectedReleaseSchema,
    language: z
      .strictObject({
        /** What the name alone tells a reader. `null` means it doesn't say. */
        name: NameLanguagesSchema,
        /** What is really in the release. Absent when the listing doesn't settle it. */
        actual: ActualLanguagesSchema.optional(),
      })
      .optional(),
    originalLanguage: LanguageCodeSchema.optional(),
    listing: z
      .strictObject({
        category: NonEmptyStringSchema.optional(),
        /** The lines of the description about tracks and format, not all of it. */
        description: NonEmptyStringSchema.optional(),
        files: z
          .array(
            z.strictObject({
              path: NonEmptyStringSchema,
              /** Sites round sizes, so this is approximate. */
              sizeBytes: z.number().int().min(0),
            }),
          )
          .min(1)
          .optional(),
        /** How many files a long list leaves out. */
        filesOmitted: z.number().int().min(1).optional(),
      })
      .optional(),
    tags: z.array(z.string().regex(/^[a-z0-9]+(_[a-z0-9]+)*$/, 'expected a snake_case tag')),
    notes: NonEmptyStringSchema.optional(),
    source: z.discriminatedUnion('kind', [
      UpstreamSourceSchema,
      ListingSourceSchema,
      InventedSourceSchema,
    ]),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value.expected).length === 0 && value.language === undefined) {
      ctx.addIssue({ code: 'custom', message: 'the case labels nothing' });
    }
    if ((value.expected.seasons?.length ?? 0) > 1 && (value.expected.episodes?.length ?? 0) > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['expected', 'episodes'],
        message: 'episodes cannot be given when multiple seasons are present',
      });
    }
  });
export type ReleaseCase = z.infer<typeof ReleaseCaseSchema>;
