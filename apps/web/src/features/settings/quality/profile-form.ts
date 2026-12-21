import type { MediaType, Quality, QualityProfile, QualitySizeLimit } from '@arrhub/contracts';
import type { api } from '@/api';
import type { BodyOf } from '../_shared/body';
import { openLimit } from './size';

export type CreateProfileBody = BodyOf<typeof api.quality.createProfile>;
export type UpdateProfileBody = BodyOf<typeof api.quality.updateProfile>;

export interface ProfileForm {
  name: string;
  /** Empty for a profile any type can use. */
  mediaType: MediaType | '';
  /** In the order of `qualities`, worst first. */
  allowedQualities: string[];
  allowUpgrades: boolean;
  upgradeUntilQuality: string;
  /** One for each allowed quality. */
  sizeLimits: QualitySizeLimit[];
  preferredQualities: string[] | undefined;
}

/**
 * The qualities a profile for this type can allow. Music's are its own, named by format and
 * bitrate; every other type, and a profile for any type, has the video ones.
 */
export const qualitiesFor = (qualities: Quality[], mediaType: MediaType | ''): Quality[] =>
  qualities.filter((quality) =>
    mediaType === 'music'
      ? quality.mediaType === 'music'
      : quality.mediaType === undefined || quality.mediaType === mediaType,
  );

/** The form for another type: what it allowed that the type can't have goes, or all if nothing is left. */
export const setMediaType = (
  form: ProfileForm,
  mediaType: MediaType | '',
  qualities: Quality[],
): ProfileForm => {
  const fits = qualitiesFor(qualities, mediaType).map(({ name }) => name);
  const kept = form.allowedQualities.filter((name) => fits.includes(name));
  return setAllowed({ ...form, mediaType }, kept.length > 0 ? kept : fits, qualities);
};

export const toProfileForm = (
  profile: QualityProfile | undefined,
  qualities: Quality[],
): ProfileForm => {
  if (!profile) {
    const all = qualitiesFor(qualities, '').map(({ name }) => name);
    return {
      name: '',
      mediaType: '',
      allowedQualities: all,
      allowUpgrades: true,
      upgradeUntilQuality: all.at(-1) ?? '',
      sizeLimits: all.map(openLimit),
      preferredQualities: undefined,
    };
  }
  return {
    name: profile.name,
    mediaType: profile.mediaType ?? '',
    allowedQualities: [...profile.allowedQualities],
    allowUpgrades: profile.allowUpgrades,
    upgradeUntilQuality: profile.upgradeUntilQuality ?? '',
    sizeLimits: profile.allowedQualities.map(
      (quality) =>
        profile.sizeLimits.find((limit) => limit.quality === quality) ?? openLimit(quality),
    ),
    preferredQualities: profile.preferredQualities,
  };
};

/** Allows or stops qualities, keeping them worst first and each with its size limits. */
export const setAllowed = (
  form: ProfileForm,
  allowed: string[],
  qualities: Quality[],
): ProfileForm => {
  const ordered = qualities.map(({ name }) => name).filter((name) => allowed.includes(name));
  const upgradeUntil = ordered.includes(form.upgradeUntilQuality)
    ? form.upgradeUntilQuality
    : (ordered.at(-1) ?? '');
  return {
    ...form,
    allowedQualities: ordered,
    upgradeUntilQuality: upgradeUntil,
    sizeLimits: ordered.map(
      (quality) => form.sizeLimits.find((limit) => limit.quality === quality) ?? openLimit(quality),
    ),
  };
};

export const profileProblems = (form: ProfileForm): Record<string, string> => {
  const problems: Record<string, string> = {};
  if (form.name.trim() === '') problems['name'] = 'Give it a name.';
  if (form.allowedQualities.length === 0)
    problems['allowedQualities'] = 'Allow at least one quality.';
  return problems;
};

/** The whole profile, as both creating and changing it take. */
export const toProfileBody = (form: ProfileForm): CreateProfileBody & UpdateProfileBody => {
  const preferred = form.preferredQualities?.filter((name) => form.allowedQualities.includes(name));
  return {
    name: form.name.trim(),
    ...(form.mediaType && { mediaType: form.mediaType }),
    allowedQualities: form.allowedQualities,
    allowUpgrades: form.allowUpgrades,
    sizeLimits: form.sizeLimits,
    ...(form.upgradeUntilQuality && { upgradeUntilQuality: form.upgradeUntilQuality }),
    ...(preferred && preferred.length > 0 && { preferredQualities: preferred }),
  };
};
