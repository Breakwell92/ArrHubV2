import { z } from 'zod';
import { IsoDateTimeSchema, NonEmptyStringSchema } from './common.js';
import { EpisodeIdSchema, QualityProfileIdSchema, TitleIdSchema } from './ids.js';

/*
 * Music. An album is a `Title` of media type `music`, whose `externalIds.musicbrainz` is its
 * MusicBrainz release group. Its tracks are its episodes, all in season 1 and numbered in order
 * across its discs, so the search, the importer and monitoring work as they do for a series. What
 * only music has, such as the artist and each track's disc and length, is kept beside them here.
 */

export const MusicArtistIdSchema = z.uuid().brand('MusicArtistId');
export type MusicArtistId = z.infer<typeof MusicArtistIdSchema>;

/** A MusicBrainz id: any UUID, as MusicBrainz's older ids are not all of one version. */
export const MusicBrainzIdSchema = z.guid();

/** An album's primary type, as MusicBrainz has them. */
export const AlbumTypeSchema = z.enum(['album', 'ep', 'single', 'broadcast', 'other']);
export type AlbumType = z.infer<typeof AlbumTypeSchema>;

/** An artist in the library. A monitored artist's new albums are added as they come out. */
export const MusicArtistSchema = z.strictObject({
  id: MusicArtistIdSchema,
  musicbrainzId: MusicBrainzIdSchema,
  name: NonEmptyStringSchema,
  sortName: NonEmptyStringSchema.optional(),
  /** What tells two artists of the same name apart. */
  disambiguation: NonEmptyStringSchema.optional(),
  /** Person, Group, Orchestra, Choir, Character or Other. */
  type: NonEmptyStringSchema.optional(),
  /** ISO 3166-1 code, such as GB. */
  country: NonEmptyStringSchema.optional(),
  beginYear: z.number().int().min(1000).max(9999).optional(),
  endYear: z.number().int().min(1000).max(9999).optional(),
  monitored: z.boolean(),
  /** The kinds of album added for a monitored artist. */
  albumTypes: z.array(AlbumTypeSchema).min(1),
  /** Also compilations, live albums, remixes, soundtracks and the like. */
  includeSecondary: z.boolean(),
  /** For the albums added for the artist. */
  qualityProfileId: QualityProfileIdSchema.optional(),
  rootFolder: NonEmptyStringSchema.optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type MusicArtist = z.infer<typeof MusicArtistSchema>;

/** What a library album keeps beyond its title. */
export const MusicAlbumSchema = z.strictObject({
  titleId: TitleIdSchema,
  /** The library artist it is filed under. Absent when that artist was removed. */
  artistId: MusicArtistIdSchema.optional(),
  /** The credit as printed, such as "Lemaitre & RebMoe". */
  artistCredit: NonEmptyStringSchema.optional(),
  /** The MusicBrainz ids of the artists in the credit. */
  artistMusicbrainzIds: z.array(MusicBrainzIdSchema),
  primaryType: NonEmptyStringSchema.optional(),
  /** Such as Compilation or Live. Empty for a studio album. */
  secondaryTypes: z.array(NonEmptyStringSchema),
  /** The MusicBrainz release, one edition of the album, whose track list the album has. */
  editionId: MusicBrainzIdSchema.optional(),
});
export type MusicAlbum = z.infer<typeof MusicAlbumSchema>;

/** What a track keeps beyond its episode. */
export const MusicTrackSchema = z.strictObject({
  episodeId: EpisodeIdSchema,
  titleId: TitleIdSchema,
  discNumber: z.number().int().min(1),
  /** Its place on its disc. */
  trackNumber: z.number().int().min(1),
  /** The number as printed, such as A1 on vinyl. */
  number: NonEmptyStringSchema.optional(),
  lengthSeconds: z.number().int().min(0).optional(),
  recordingId: MusicBrainzIdSchema.optional(),
  /** The track's own credit, when it isn't the album's, as with a guest. */
  artistCredit: NonEmptyStringSchema.optional(),
});
export type MusicTrack = z.infer<typeof MusicTrackSchema>;

/** Audio formats a release name can give. */
export const AudioFormatSchema = z.enum([
  'flac',
  'alac',
  'ape',
  'wavpack',
  'wav',
  'dsd',
  'mp3',
  'aac',
  'opus',
  'vorbis',
  'wma',
]);
export type AudioFormat = z.infer<typeof AudioFormatSchema>;

/** What a music release name says beyond the album: who, and how it is encoded. */
export const ParsedMusicSchema = z.strictObject({
  artist: z.string().min(1).optional(),
  /** Everything an artist put out, or several of their albums, such as "Discography". */
  discography: z.boolean(),
  /** The years a discography spans, as in "(1993-2016)". */
  fromYear: z.number().int().min(1800).max(9999).optional(),
  toYear: z.number().int().min(1800).max(9999).optional(),
  format: AudioFormatSchema.optional(),
  lossless: z.boolean().optional(),
  /** A constant bitrate, or an average one. */
  bitrateKbps: z.number().int().positive().optional(),
  /** LAME's variable bitrate presets. `other` for VBR without one. */
  vbr: z.enum(['V0', 'V1', 'V2', 'other']).optional(),
  bitDepth: z.number().int().positive().optional(),
  sampleRateKhz: z.number().positive().optional(),
});
export type ParsedMusic = z.infer<typeof ParsedMusicSchema>;
