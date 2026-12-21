import type { MediaType, QualityProfile } from '@arrhub/contracts';

/**
 * The profiles a title of this type can use: its type's, then those with no type. Music has
 * qualities of its own, and a profile with no type holds video ones, so music gets only its own.
 */
export const profilesFor = (profiles: readonly QualityProfile[], mediaType: MediaType) => [
  ...profiles.filter((profile) => profile.mediaType === mediaType),
  ...(mediaType === 'music' ? [] : profiles.filter((profile) => profile.mediaType === undefined)),
];

/** The profiles grouped by type, in the order given, with untyped ones last. Empty groups are left out. */
export const profileGroups = <Type extends MediaType>(
  profiles: readonly QualityProfile[],
  mediaTypes: readonly Type[],
): { mediaType: Type | undefined; profiles: QualityProfile[] }[] =>
  [
    ...mediaTypes.map((mediaType) => ({
      mediaType: mediaType,
      profiles: profiles.filter((profile) => profile.mediaType === mediaType),
    })),
    {
      mediaType: undefined,
      profiles: profiles.filter(
        (profile) =>
          profile.mediaType === undefined ||
          !(mediaTypes as readonly MediaType[]).includes(profile.mediaType),
      ),
    },
  ].filter((group) => group.profiles.length > 0);
