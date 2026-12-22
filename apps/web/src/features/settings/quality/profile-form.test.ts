import type { Quality, QualityProfile, QualityProfileId } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import {
  profileProblems,
  qualitiesFor,
  setAllowed,
  setMediaType,
  toProfileBody,
  toProfileForm,
} from './profile-form';

const qualities: Quality[] = ['HDTV-720p', 'WEBDL-1080p', 'Bluray-1080p', 'Remux-2160p'].map(
  (name, order) => ({ name, source: 'web', order }),
);
const profile: QualityProfile = {
  id: '00000000-0000-4000-8000-000000000001' as QualityProfileId,
  name: '1080p',
  allowedQualities: ['WEBDL-1080p', 'Bluray-1080p'],
  preferredQualities: ['Bluray-1080p'],
  sizeLimits: [{ quality: 'WEBDL-1080p', minMbPerMinute: 5, maxMbPerMinute: 80 }],
  upgradeUntilQuality: 'Bluray-1080p',
  allowUpgrades: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

it('gives every allowed quality its size limits', () => {
  const form = toProfileForm(profile, qualities);
  expect(form.sizeLimits).toEqual([
    { quality: 'WEBDL-1080p', minMbPerMinute: 5, maxMbPerMinute: 80 },
    { quality: 'Bluray-1080p', minMbPerMinute: 0 },
  ]);
});

it('keeps allowed qualities worst first, and moves the upgrade target off a stopped one', () => {
  const form = setAllowed(
    toProfileForm(profile, qualities),
    ['Remux-2160p', 'WEBDL-1080p'],
    qualities,
  );
  expect(form.allowedQualities).toEqual(['WEBDL-1080p', 'Remux-2160p']);
  expect(form.upgradeUntilQuality).toBe('Remux-2160p');
  expect(form.sizeLimits.map(({ quality }) => quality)).toEqual(['WEBDL-1080p', 'Remux-2160p']);
  expect(form.sizeLimits[0]).toMatchObject({ maxMbPerMinute: 80 });
  // A preferred quality that is no longer allowed is dropped.
  expect(toProfileBody(form)).not.toHaveProperty('preferredQualities');
});

it('starts a new profile with everything allowed, and needs a name', () => {
  const form = toProfileForm(undefined, qualities);
  expect(form.allowedQualities).toHaveLength(4);
  expect(form.upgradeUntilQuality).toBe('Remux-2160p');
  expect(profileProblems(form)).toEqual({ name: 'Give it a name.' });
  expect(profileProblems(setAllowed({ ...form, name: 'x' }, [], qualities))).toEqual({
    allowedQualities: 'Allow at least one quality.',
  });
});

it("offers music's qualities only to a music profile, and video ones to the rest", () => {
  const mixed: Quality[] = [
    ...qualities,
    { name: 'MP3-320', source: 'Audio', order: 10, mediaType: 'music' },
    { name: 'FLAC', source: 'Audio', order: 11, mediaType: 'music' },
  ];
  const names = (list: Quality[]) => list.map(({ name }) => name);
  expect(names(qualitiesFor(mixed, 'music'))).toEqual(['MP3-320', 'FLAC']);
  expect(names(qualitiesFor(mixed, 'film'))).toEqual(names(qualities));
  expect(names(qualitiesFor(mixed, ''))).toEqual(names(qualities));
  expect(toProfileForm(undefined, mixed).allowedQualities).toEqual(names(qualities));

  const music = setMediaType(toProfileForm(profile, mixed), 'music', mixed);
  expect(music.allowedQualities).toEqual(['MP3-320', 'FLAC']);
  expect(music.upgradeUntilQuality).toBe('FLAC');
  const back = setMediaType({ ...music, allowedQualities: ['FLAC'] }, 'music', mixed);
  expect(back.allowedQualities).toEqual(['FLAC']);
});
