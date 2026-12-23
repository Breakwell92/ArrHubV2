import { z } from 'zod';
import {
  AlbumTypeSchema,
  MusicAlbumSchema,
  MusicArtistIdSchema,
  MusicArtistSchema,
  MusicTrackSchema,
  NonEmptyStringSchema,
  TitleIdSchema,
} from '../domain/index.js';
import {
  MetadataAlbumSchema,
  MetadataArtistSchema,
  MetadataTrackMatchSchema,
} from '../plugins/metadata.js';
import { LibraryTitleSchema } from './library.js';
import { defineRoute } from './route.js';

/*
 * Music beyond what every media type shares. An album is a library title like any other: add a
 * single album with `library.add` and its MusicBrainz release group id, and read, change and remove
 * it with the library routes. Its tracks are its episodes, all in season 1, numbered in order across
 * its discs. These routes add whole artists, and give what only music has.
 */

/** An artist in the library, with how many of their albums are there and downloaded. */
export const MusicArtistEntrySchema = MusicArtistSchema.extend({
  albumCount: z.number().int().min(0),
  downloadedCount: z.number().int().min(0),
});
export type MusicArtistEntry = z.infer<typeof MusicArtistEntrySchema>;

/** An artist with their albums in the library, oldest first. */
export const MusicArtistDetailSchema = MusicArtistSchema.extend({
  albums: z.array(LibraryTitleSchema),
});
export type MusicArtistDetail = z.infer<typeof MusicArtistDetailSchema>;

/** An artist MusicBrainz knows, and the library artist it already is, if any. */
export const MusicArtistLookupSchema = MetadataArtistSchema.extend({
  artistId: MusicArtistIdSchema.optional(),
});
export type MusicArtistLookup = z.infer<typeof MusicArtistLookupSchema>;

/** A song MusicBrainz knows, with the albums it is on, and the library title each already is. */
export const MusicTrackLookupSchema = MetadataTrackMatchSchema.extend({
  albums: z.array(MetadataAlbumSchema.extend({ titleId: TitleIdSchema.optional() })).min(1),
});
export type MusicTrackLookup = z.infer<typeof MusicTrackLookupSchema>;

/**
 * Left out: monitored, albums and EPs without compilations or live albums, the default music
 * quality profile and media folder, and no search. `monitorAlbums` says whether the albums already
 * out are wanted too, or only those to come.
 */
export const AddMusicArtistSchema = MusicArtistSchema.pick({
  musicbrainzId: true,
  qualityProfileId: true,
  rootFolder: true,
}).extend({
  monitored: z.boolean().optional(),
  albumTypes: z.array(AlbumTypeSchema).min(1).optional(),
  includeSecondary: z.boolean().optional(),
  monitorAlbums: z.enum(['all', 'future']).optional(),
  searchNow: z.boolean().optional(),
});
export type AddMusicArtist = z.infer<typeof AddMusicArtistSchema>;

/** A null quality profile goes back to the default. */
export const UpdateMusicArtistSchema = z
  .strictObject({
    monitored: z.boolean(),
    albumTypes: z.array(AlbumTypeSchema).min(1),
    includeSecondary: z.boolean(),
    qualityProfileId: MusicArtistSchema.shape.qualityProfileId.unwrap().nullable(),
  })
  .partial();

/** What a library album has beyond its title: its artist, edition and each track's disc and length. */
export const MusicAlbumDetailSchema = z.strictObject({
  album: MusicAlbumSchema,
  /** In the order of the album's episodes. */
  tracks: z.array(MusicTrackSchema),
});
export type MusicAlbumDetail = z.infer<typeof MusicAlbumDetailSchema>;

const artistParams = z.strictObject({ artistId: MusicArtistIdSchema });

export const musicRoutes = {
  listArtists: defineRoute({
    method: 'GET',
    path: '/api/music/artists',
    summary: 'List the artists in the library, by sort name',
    auth: 'device',
    access: 'member',
    responses: { 200: z.strictObject({ items: z.array(MusicArtistEntrySchema) }) },
  }),
  lookupArtists: defineRoute({
    method: 'GET',
    path: '/api/music/lookup/artists',
    summary: 'Search MusicBrainz for artists to add',
    auth: 'device',
    access: 'member',
    query: z.strictObject({ text: NonEmptyStringSchema }),
    responses: { 200: z.strictObject({ items: z.array(MusicArtistLookupSchema) }) },
    errors: [502, 503],
  }),
  lookupTracks: defineRoute({
    method: 'GET',
    path: '/api/music/lookup/tracks',
    summary: 'Search MusicBrainz for a song, to add an album, EP or single it is on',
    auth: 'device',
    access: 'member',
    query: z.strictObject({ text: NonEmptyStringSchema }),
    responses: { 200: z.strictObject({ items: z.array(MusicTrackLookupSchema) }) },
    errors: [502, 503],
  }),
  addArtist: defineRoute({
    method: 'POST',
    path: '/api/music/artists',
    summary: 'Add an artist and their albums',
    auth: 'device',
    access: 'member',
    body: AddMusicArtistSchema,
    responses: { 201: MusicArtistDetailSchema },
    errors: [404, 409, 502, 503],
  }),
  getArtist: defineRoute({
    method: 'GET',
    path: '/api/music/artists/:artistId',
    summary: 'Get an artist with their albums in the library',
    auth: 'device',
    access: 'member',
    params: artistParams,
    responses: { 200: MusicArtistDetailSchema },
    errors: [404],
  }),
  updateArtist: defineRoute({
    method: 'PATCH',
    path: '/api/music/artists/:artistId',
    summary: "Change an artist's monitoring, the albums added for them, or their quality profile",
    auth: 'device',
    access: 'member',
    params: artistParams,
    body: UpdateMusicArtistSchema,
    responses: { 200: MusicArtistDetailSchema },
    errors: [404],
  }),
  removeArtist: defineRoute({
    method: 'DELETE',
    path: '/api/music/artists/:artistId',
    summary: 'Remove an artist and their albums from the library. Files stay on disk',
    auth: 'device',
    access: 'member',
    params: artistParams,
    responses: { 204: null },
    errors: [404],
  }),
  refreshArtist: defineRoute({
    method: 'POST',
    path: '/api/music/artists/:artistId/refresh',
    summary: "Look for the artist's new albums now, and add them",
    auth: 'device',
    access: 'member',
    params: artistParams,
    responses: { 200: MusicArtistDetailSchema },
    errors: [404, 502, 503],
  }),
  getAlbum: defineRoute({
    method: 'GET',
    path: '/api/music/albums/:titleId',
    summary: "Get an album's artist, edition, and each track's disc, number and length",
    auth: 'device',
    access: 'member',
    params: z.strictObject({ titleId: TitleIdSchema }),
    responses: { 200: MusicAlbumDetailSchema },
    errors: [404],
  }),
};
