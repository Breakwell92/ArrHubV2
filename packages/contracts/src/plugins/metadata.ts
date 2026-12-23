import { z } from 'zod';
import {
  EpisodeSchema,
  GamePlatformSchema,
  GameRegionSchema,
  NonEmptyStringSchema,
  SeasonSchema,
  TitleFormatSchema,
  TitleSchema,
  type AlbumType,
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
  format: TitleFormatSchema.optional(),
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
  lengthSeconds: z.number().int().min(0).optional(),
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
  z.strictObject({
    kind: z.literal('genre'),
    /** Its name, such as Fantasy. Providers that name the same genre share a row. */
    genre: NonEmptyStringSchema,
    /** The most popular first. */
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

/*
 * Games: the platforms a game is on, and when it came out on each, in each region. Only a provider
 * of games has these, so they come from their own method, as details and people do, and
 * `MetadataTitle` stays the same for every media type.
 */

/** How exact a release date is. A quarter or a year is all a provider knows of some. */
export const GameDatePrecisionSchema = z.enum(['day', 'month', 'quarter', 'year', 'unknown']);
export type GameDatePrecision = z.infer<typeof GameDatePrecisionSchema>;

/** A platform a game is on, as ArrHub's `GamePlatform` and as the provider has it. */
export const MetadataGamePlatformSchema = z.strictObject({
  /** The provider's own id for the platform, such as IGDB's 6 for Windows. */
  providerId: NonEmptyStringSchema,
  /** ArrHub's platform, or `other` for one ArrHub doesn't list. */
  platform: GamePlatformSchema,
  /** The provider's name for it, such as `PC (Microsoft Windows)`. */
  name: NonEmptyStringSchema.optional(),
  abbreviation: NonEmptyStringSchema.optional(),
});
export type MetadataGamePlatform = z.infer<typeof MetadataGamePlatformSchema>;

/** When a game came out, or comes out, on one platform in one region. */
export const MetadataGameReleaseSchema = z
  .strictObject({
    /** Missing when the provider doesn't say which platform. */
    platform: MetadataGamePlatformSchema.optional(),
    region: GameRegionSchema,
    precision: GameDatePrecisionSchema,
    /** The day, only when the precision is `day`. */
    date: z.iso.date().optional(),
    /** Missing only when the precision is `unknown`. */
    year: z.number().int().min(1900).max(9999).optional(),
    /** Only when the precision is `day` or `month`. */
    month: z.number().int().min(1).max(12).optional(),
    /** Only when the precision is `quarter`. */
    quarter: z.number().int().min(1).max(4).optional(),
    /** The provider's own words for it, such as `Q3 2026` or `TBD`. */
    human: NonEmptyStringSchema.optional(),
  })
  .superRefine((release, context) => {
    const { precision } = release;
    const only = (field: 'date' | 'month' | 'quarter', allowed: readonly GameDatePrecision[]) => {
      if (release[field] !== undefined && !allowed.includes(precision)) {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: `a ${precision} release date has no ${field}`,
        });
      }
    };
    only('date', ['day']);
    only('month', ['day', 'month']);
    only('quarter', ['quarter']);
    if (release.year !== undefined && precision === 'unknown') {
      context.addIssue({ code: 'custom', path: ['year'], message: 'an unknown date has no year' });
    }
  });
export type MetadataGameRelease = z.infer<typeof MetadataGameReleaseSchema>;

/** A game, with the platforms it is on and its release dates per platform and region. */
export const MetadataGameSchema = z.strictObject({
  title: MetadataTitleSchema.refine((title) => title.mediaType === 'game', 'not a game'),
  platforms: z.array(MetadataGamePlatformSchema),
  /** Earliest first. Dates the provider doesn't know yet come last. */
  releaseDates: z.array(MetadataGameReleaseSchema),
});
export type MetadataGame = z.infer<typeof MetadataGameSchema>;

/** A provider of games that knows their platforms and release dates. */
export interface MetadataGameDescriber {
  /**
   * The game, as `get` gives it, with its platforms and release dates. Nothing when the game doesn't
   * exist, the ref isn't a `game`, or the provider can't look up that kind of id.
   */
  game(ref: MetadataRef, options?: CallOptions): Promise<MetadataGame | undefined>;
}

export const canDescribeGames = (value: unknown): value is MetadataGameDescriber =>
  typeof value === 'object' &&
  value !== null &&
  'game' in value &&
  typeof value.game === 'function';

/**
 * A provider whose answers ArrHub may keep only for a short while, as IGDB's, which Twitch allows
 * for 24 hours. The library then stores only the provider's id for a title, and fills in the name,
 * year, summary and cover from here each time it shows or searches for it.
 */
export interface MetadataCacheReader {
  /**
   * What the provider still has for the title from an earlier call, without asking it again.
   * Nothing when it never had it, or it has expired.
   */
  cached(ref: MetadataRef): MetadataTitle | undefined;
  /**
   * Several titles, as `get` gives them, in as few requests as the provider allows. Those it
   * doesn't know, or can't look up, are left out.
   */
  getMany(refs: readonly MetadataRef[], options?: CallOptions): Promise<MetadataTitle[]>;
}

export const canReadCache = (value: unknown): value is MetadataCacheReader =>
  typeof value === 'object' &&
  value !== null &&
  'cached' in value &&
  typeof value.cached === 'function' &&
  'getMany' in value &&
  typeof value.getMany === 'function';

/*
 * Music: artists, and an album's artist credit and editions with their track lists. Only a
 * provider of music has these, so they come from their own methods, as games' platforms do, and
 * `MetadataTitle` stays the same for every media type. An album is a `MetadataTitle` of media type
 * `music`; at MusicBrainz it is a release group, and its editions are releases.
 */

/** A year with four digits, for when an artist began or ended. */
const artistYear = z.number().int().min(1000).max(9999);

/** An artist: a person, group, orchestra or other. */
export const MetadataArtistSchema = z.strictObject({
  /** The provider's own id, such as a MusicBrainz UUID. */
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  sortName: NonEmptyStringSchema.optional(),
  /** What tells two artists of the same name apart, such as "pre-Radiohead group". */
  disambiguation: NonEmptyStringSchema.optional(),
  /** Person, Group, Orchestra, Choir, Character or Other. */
  type: NonEmptyStringSchema.optional(),
  /** ISO 3166-1 code, such as GB. */
  country: NonEmptyStringSchema.optional(),
  /** The year they were born or formed, and died or split up. */
  beginYear: artistYear.optional(),
  endYear: artistYear.optional(),
});
export type MetadataArtist = z.infer<typeof MetadataArtistSchema>;

/** An album, single or EP, with who it is by. */
export const MetadataAlbumSchema = z.strictObject({
  title: MetadataTitleSchema.refine((title) => title.mediaType === 'music', 'not music'),
  /** The artist credit as printed, such as "Lemaitre & RebMoe". */
  artist: NonEmptyStringSchema.optional(),
  /** The provider's ids of the artists in the credit, in its order. */
  artistIds: z.array(NonEmptyStringSchema),
  /** Album, Single, EP, Broadcast or Other. */
  primaryType: NonEmptyStringSchema.optional(),
  /** Such as Compilation, Live, Remix or Soundtrack. Empty for a studio album. */
  secondaryTypes: z.array(NonEmptyStringSchema),
  disambiguation: NonEmptyStringSchema.optional(),
});
export type MetadataAlbum = z.infer<typeof MetadataAlbumSchema>;

/** A song found by its name, with the albums, EPs and singles it is on. */
export const MetadataTrackMatchSchema = z.strictObject({
  /** The provider's id of the recording. One of them, when several recordings are told as one. */
  recordingId: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  /** The artist credit as printed. */
  artist: NonEmptyStringSchema.optional(),
  artistIds: z.array(NonEmptyStringSchema),
  lengthSeconds: z.number().int().min(0).optional(),
  /** The artist's own albums first, then EPs, singles, and compilations and the like. */
  albums: z.array(MetadataAlbumSchema).min(1),
});
export type MetadataTrackMatch = z.infer<typeof MetadataTrackMatchSchema>;

/** One edition of an album, such as the 1997 Japanese CD or the 2008 vinyl. */
export const MetadataAlbumEditionSchema = z.strictObject({
  id: NonEmptyStringSchema,
  /** Empty when the provider has none. */
  title: z.string(),
  /** Official, Promotion, Bootleg or Pseudo-Release. */
  status: NonEmptyStringSchema.optional(),
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  date: z
    .string()
    .regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/)
    .optional(),
  country: NonEmptyStringSchema.optional(),
  disambiguation: NonEmptyStringSchema.optional(),
  /** Each disc's format, such as CD, 12" Vinyl or Digital Media. */
  formats: z.array(NonEmptyStringSchema),
  discCount: z.number().int().min(0),
  trackCount: z.number().int().min(0),
});
export type MetadataAlbumEdition = z.infer<typeof MetadataAlbumEditionSchema>;

/** A track of one edition, with its length and recording. */
export const MetadataAlbumTrackSchema = MetadataTrackSchema.extend({
  /** The number as printed, such as A1 on vinyl. */
  number: NonEmptyStringSchema.optional(),
  /** The provider's id of the recording, which is the same on every edition. */
  recordingId: NonEmptyStringSchema.optional(),
  /** The track's own credit, when it isn't the album's, as with a guest. */
  artist: NonEmptyStringSchema.optional(),
});
export type MetadataAlbumTrack = z.infer<typeof MetadataAlbumTrackSchema>;

/** An edition with its track list, discs and tracks numbered by position from 1. */
export const MetadataAlbumEditionDetailsSchema = MetadataAlbumEditionSchema.extend({
  artist: NonEmptyStringSchema.optional(),
  artistIds: z.array(NonEmptyStringSchema),
  tracks: z.array(MetadataAlbumTrackSchema),
});
export type MetadataAlbumEditionDetails = z.infer<typeof MetadataAlbumEditionDetailsSchema>;

/** Which of an artist's albums to list. */
export interface MetadataAlbumsFilter {
  /** Album and EP unless given. */
  types?: readonly AlbumType[];
  /** Also compilations, live albums, remixes, soundtracks, demos and the like. Off unless given. */
  includeSecondary?: boolean;
}

/** A provider of music that knows artists, and albums' credits, editions and track lists. */
export interface MetadataMusicDescriber {
  /** Artists, best match first. */
  searchArtists(text: string, options?: CallOptions): Promise<MetadataArtist[]>;
  /** Nothing when there is no such artist. */
  artist(id: string, options?: CallOptions): Promise<MetadataArtist | undefined>;
  /** Albums with their artists, best match first. A year puts that year's first. */
  searchAlbums(text: string, year?: number, options?: CallOptions): Promise<MetadataAlbum[]>;
  /**
   * Songs whose title and artist hold the words, best match first, each once with the albums it is
   * on. Songs on no album are left out.
   */
  searchTracks(text: string, options?: CallOptions): Promise<MetadataTrackMatch[]>;
  /** An album, as `get` gives it, with its artist. Nothing when there is no such album. */
  album(id: string, options?: CallOptions): Promise<MetadataAlbum | undefined>;
  /** An artist's albums, oldest first. Empty when there is no such artist. */
  artistAlbums(
    artistId: string,
    filter?: MetadataAlbumsFilter,
    options?: CallOptions,
  ): Promise<MetadataAlbum[]>;
  /** An album's editions, which MusicBrainz calls releases. Empty when there is no such album. */
  releases(albumId: string, options?: CallOptions): Promise<MetadataAlbumEdition[]>;
  /** One edition with its track list. Nothing when there is no such edition. */
  release(id: string, options?: CallOptions): Promise<MetadataAlbumEditionDetails | undefined>;
}

export const canDescribeMusic = (value: unknown): value is MetadataMusicDescriber =>
  typeof value === 'object' &&
  value !== null &&
  'artistAlbums' in value &&
  typeof value.artistAlbums === 'function' &&
  'release' in value &&
  typeof value.release === 'function';
