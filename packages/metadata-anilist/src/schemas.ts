import { z } from 'zod';

// Only the fields the queries ask for. No transforms: a cached answer is checked again with the
// same schema when it is read.

const text = z.string().nullish();
const number = z.number().int().nullish();

const fuzzyDate = z.object({ year: number, month: number, day: number }).nullish();

const title = z.object({ romaji: text, english: text, native: text });

const summary = z.object({
  id: z.number().int().positive(),
  format: text,
  isAdult: z.boolean().nullish(),
  countryOfOrigin: text,
  episodes: number,
  duration: number,
  synonyms: z.array(z.string().nullable()).nullish(),
  title: title.nullish(),
  description: text,
  startDate: fuzzyDate,
  coverImage: z.object({ extraLarge: text, large: text }).nullish(),
  bannerImage: text,
});
export type AniListSummary = z.infer<typeof summary>;

export const MediaSchema = summary.extend({
  studios: z.object({ nodes: z.array(z.object({ name: z.string() }).nullable()) }).nullish(),
  relations: z
    .object({
      edges: z.array(
        z
          .object({
            relationType: text,
            node: z
              .object({ id: z.number().int().positive(), type: text, title: title.nullish() })
              .nullish(),
          })
          .nullable(),
      ),
    })
    .nullish(),
});
export type AniListMedia = z.infer<typeof MediaSchema>;

/** A list in which one bad entry becomes null rather than losing the rest. */
const listOf = <T extends z.ZodType>(item: T) =>
  z
    .array(item.nullable().catch(null))
    .refine(
      (items) => items.length === 0 || items.some((entry) => entry !== null),
      'no entry could be read',
    );

const page = z.object({ media: listOf(summary) });

export const SearchSchema = z.object({ Page: page });

export const DetailsSchema = z.object({ Media: MediaSchema.nullable() });

export const ListsSchema = z.object({ trending: page, popular: page, upcoming: page });

export const RecommendationsSchema = z.object({
  Media: z
    .object({
      recommendations: z
        .object({
          nodes: listOf(z.object({ mediaRecommendation: summary.nullable() })),
        })
        .nullish(),
    })
    .nullable(),
});

export const ScheduleSchema = z.object({
  Media: z
    .object({
      format: text,
      episodes: number,
      airingSchedule: z
        .object({
          pageInfo: z.object({ hasNextPage: z.boolean().nullish() }).nullish(),
          nodes: z.array(
            z.object({ episode: z.number().int(), airingAt: z.number().int() }).nullable(),
          ),
        })
        .nullish(),
    })
    .nullable(),
});
export type AniListSchedule = NonNullable<z.infer<typeof ScheduleSchema>['Media']>;

const browsed = summary.extend({ genres: z.array(z.string().nullable()).nullish() });
export type AniListBrowsed = z.infer<typeof browsed>;

const browsedPage = z.object({ media: listOf(browsed) });

export const BrowseSchema = z.object({ Page: browsedPage });

export const GenresSchema = z.object({
  first: browsedPage,
  second: browsedPage,
  third: browsedPage,
});

export const BrowseLikeSchema = z.object({
  Media: z
    .object({
      recommendations: z
        .object({ nodes: listOf(z.object({ mediaRecommendation: browsed.nullable() })) })
        .nullish(),
    })
    .nullable(),
});

// The detail and person views.

const image = z.object({ large: text }).nullish();
const personName = z.object({ full: text, native: text }).nullish();
const voiceActor = z.object({ id: z.number().int().positive(), name: personName, image });

export const ViewSchema = z.object({
  Media: summary
    .extend({
      genres: z.array(z.string().nullable()).nullish(),
      averageScore: number,
      characters: z
        .object({
          edges: listOf(
            z.object({
              role: text,
              node: z
                .object({
                  id: z.number().int().positive(),
                  name: z.object({ full: text }).nullish(),
                  image,
                })
                .nullish(),
              japanese: z.array(voiceActor.nullable().catch(null)).nullish(),
              english: z.array(voiceActor.nullable().catch(null)).nullish(),
            }),
          ),
        })
        .nullish(),
      recommendations: z
        .object({ nodes: listOf(z.object({ mediaRecommendation: summary.nullable() })) })
        .nullish(),
    })
    .nullable(),
});
export type AniListView = NonNullable<z.infer<typeof ViewSchema>['Media']>;

const credited = summary.extend({ type: text, popularity: number });

export const StaffSchema = z.object({
  Staff: z
    .object({
      id: z.number().int().positive(),
      name: personName,
      image,
      description: text,
      dateOfBirth: fuzzyDate,
      primaryOccupations: z.array(z.string().nullable()).nullish(),
      characterMedia: z
        .object({
          edges: z.array(
            z
              .object({
                characterRole: text,
                node: credited.nullish(),
                characters: z
                  .array(z.object({ name: z.object({ full: text }).nullish() }).nullable())
                  .nullish(),
              })
              .nullable()
              .catch(null),
          ),
        })
        .nullish(),
      staffMedia: z
        .object({
          edges: z.array(
            z.object({ staffRole: text, node: credited.nullish() }).nullable().catch(null),
          ),
        })
        .nullish(),
    })
    .nullable(),
});
export type AniListStaff = NonNullable<z.infer<typeof StaffSchema>['Staff']>;
