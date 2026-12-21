import type { QualityProfile, QualitySizeLimit } from '@arrhub/contracts';
import { isQuality } from '@arrhub/search';
import type { ArrQualityDefinition, ArrQualityProfile, ProfileItem } from './arr.js';

export type NewQualityProfile = Omit<QualityProfile, 'id' | 'createdAt' | 'updatedAt'>;

/** A quality's V2 name. Sonarr calls remuxes "Bluray-1080p Remux". Undefined if V2 has none. */
export const qualityName = (name: string | undefined): string | undefined => {
  if (name === undefined) return undefined;
  const v2 = name.replace(/^Bluray-(\d+p) Remux$/, 'Remux-$1');
  return isQuality(v2) ? v2 : undefined;
};

/** Qualities in the profile's order, lowest first, with whether they are allowed. */
interface Entry {
  name: string;
  allowed: boolean;
  id?: number | undefined;
  groupId?: number | undefined;
}
const flatten = (items: readonly ProfileItem[], allowed = true): Entry[] =>
  items.flatMap((item): Entry[] =>
    item.quality
      ? [{ name: item.quality.name, allowed: allowed && item.allowed, id: item.quality.id }]
      : flatten(item.items, allowed && item.allowed).map((entry) => ({
          ...entry,
          groupId: item.id,
        })),
  );

const limitOf = (quality: string, definition: ArrQualityDefinition | undefined) => {
  const min = Math.max(0, definition?.minSize ?? 0);
  const max =
    definition?.maxSize && definition.maxSize > 0 ? Math.max(definition.maxSize, min) : undefined;
  const wanted = definition?.preferredSize ?? 0;
  const preferred =
    wanted > 0 ? Math.min(Math.max(wanted, min), max ?? Number.POSITIVE_INFINITY) : undefined;
  const limit: QualitySizeLimit = { quality, minMbPerMinute: min };
  if (preferred !== undefined && preferred > 0) limit.preferredMbPerMinute = preferred;
  if (max !== undefined) limit.maxMbPerMinute = max;
  return limit;
};

/**
 * A Radarr or Sonarr profile as a V2 profile, with that app's size limits, or why it can't be one.
 * Size limits in the apps are per quality, not per profile, so each profile gets the app's.
 */
export const convertProfile = (
  profile: ArrQualityProfile,
  name: string,
  definitions: readonly ArrQualityDefinition[],
): NewQualityProfile | string => {
  const entries = flatten(profile.items);
  const allowed = [
    ...new Set(
      entries.filter((entry) => entry.allowed).flatMap((entry) => qualityName(entry.name) ?? []),
    ),
  ];
  if (allowed.length === 0) return 'It allows no quality ArrHub knows';
  // The cutoff is a quality or a group. Reaching the lowest allowed one in it is enough.
  const cutoff = entries
    .filter(
      (entry) => entry.allowed && (entry.id === profile.cutoff || entry.groupId === profile.cutoff),
    )
    .flatMap((entry) => qualityName(entry.name) ?? [])[0];
  const byName = new Map(
    definitions.map((definition) => [qualityName(definition.quality.name), definition]),
  );
  return {
    name,
    allowedQualities: allowed,
    sizeLimits: allowed.map((quality) => limitOf(quality, byName.get(quality))),
    ...(cutoff !== undefined && { upgradeUntilQuality: cutoff }),
    allowUpgrades: profile.upgradeAllowed,
  };
};

/** Whether a stored profile already is what the import would make. */
export const sameProfile = (stored: NewQualityProfile, wanted: NewQualityProfile): boolean => {
  const shape = (profile: NewQualityProfile) =>
    JSON.stringify([
      profile.allowedQualities,
      profile.sizeLimits.map((limit) => [
        limit.quality,
        limit.minMbPerMinute,
        limit.preferredMbPerMinute ?? null,
        limit.maxMbPerMinute ?? null,
      ]),
      profile.upgradeUntilQuality ?? null,
      profile.allowUpgrades,
    ]);
  return shape(stored) === shape(wanted);
};
