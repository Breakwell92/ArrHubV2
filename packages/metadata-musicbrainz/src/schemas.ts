import { z } from 'zod';

// Only the fields the provider reads, so the cache keeps only those. No transforms: a cached
// answer is checked again with the same schema when it is read.

const text = z.string().nullish();
const count = z.number().int().nullish();

/** MusicBrainz ids are UUIDs. */
export const mbidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const mbid = z.string().regex(mbidPattern);

const ArtistCreditSchema = z.array(
  z.object({
    name: text,
    joinphrase: text,
    artist: z.object({ id: mbid, name: text }).nullish(),
  }),
);
export type MusicBrainzArtistCredit = z.infer<typeof ArtistCreditSchema>;

export const ReleaseGroupSchema = z.object({
  id: mbid,
  title: text,
  disambiguation: text,
  'first-release-date': text,
  'primary-type': text,
  'secondary-types': z.array(z.string()).nullish(),
  'artist-credit': ArtistCreditSchema.nullish(),
});
export type MusicBrainzReleaseGroup = z.infer<typeof ReleaseGroupSchema>;

export const ReleaseGroupSearchSchema = z.object({
  'release-groups': z.array(ReleaseGroupSchema),
});

export const ReleaseGroupBrowseSchema = z.object({
  'release-group-count': count,
  'release-groups': z.array(ReleaseGroupSchema),
});

export const ArtistSchema = z.object({
  id: mbid,
  name: text,
  'sort-name': text,
  disambiguation: text,
  type: text,
  country: text,
  'life-span': z.object({ begin: text, end: text, ended: z.boolean().nullish() }).nullish(),
});
export type MusicBrainzArtistAnswer = z.infer<typeof ArtistSchema>;

export const ArtistSearchSchema = z.object({ artists: z.array(ArtistSchema) });

/** A recording search's answer. Each release says which release group it is an edition of. */
export const RecordingSearchSchema = z.object({
  recordings: z.array(
    z.object({
      id: mbid,
      title: text,
      length: count,
      'artist-credit': ArtistCreditSchema.nullish(),
      releases: z
        .array(
          z.object({
            id: mbid,
            status: text,
            date: text,
            'artist-credit': ArtistCreditSchema.nullish(),
            'release-group': ReleaseGroupSchema.pick({
              id: true,
              title: true,
              'primary-type': true,
              'secondary-types': true,
            }).nullish(),
          }),
        )
        .nullish(),
    }),
  ),
});
export type MusicBrainzRecordings = z.infer<typeof RecordingSearchSchema>['recordings'];

const ReleaseSummarySchema = z.object({
  id: mbid,
  title: text,
  status: text,
  date: text,
  country: text,
  disambiguation: text,
  media: z.array(z.object({ position: count, format: text, 'track-count': count })).nullish(),
});
export type MusicBrainzReleaseSummary = z.infer<typeof ReleaseSummarySchema>;

export const ReleaseBrowseSchema = z.object({
  'release-count': count,
  releases: z.array(ReleaseSummarySchema),
});

export const ReleaseSchema = ReleaseSummarySchema.extend({
  'artist-credit': ArtistCreditSchema.nullish(),
  media: z
    .array(
      z.object({
        position: count,
        format: text,
        title: text,
        tracks: z
          .array(
            z.object({
              id: mbid,
              position: count,
              number: text,
              title: text,
              length: count,
              recording: z.object({ id: mbid, title: text, length: count }).nullish(),
              'artist-credit': ArtistCreditSchema.nullish(),
            }),
          )
          .nullish(),
      }),
    )
    .nullish(),
});
export type MusicBrainzReleaseAnswer = z.infer<typeof ReleaseSchema>;

const thumbnail = z.url().nullish();

/** The Cover Art Archive's list of a release group's images. */
export const CoverArtSchema = z.object({
  images: z.array(
    z.object({
      front: z.boolean().nullish(),
      approved: z.boolean().nullish(),
      image: thumbnail,
      thumbnails: z
        .object({ '250': thumbnail, '500': thumbnail, '1200': thumbnail, large: thumbnail })
        .nullish(),
    }),
  ),
});
export type CoverArt = z.infer<typeof CoverArtSchema>;
