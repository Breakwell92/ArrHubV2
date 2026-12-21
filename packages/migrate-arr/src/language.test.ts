import { describe, expect, it } from 'vitest';
import { CustomFormatSchema, QualityProfileSchema } from './arr.js';
import { languagePreference, profileLanguage } from './language.js';
import { radarr } from './testing/fixtures.js';

const profiles = radarr['api/v3/qualityprofile'].map((profile) =>
  QualityProfileSchema.parse(profile),
);
const formats = radarr['api/v3/customformat'].map((format) => CustomFormatSchema.parse(format));
const named = (name: string) => {
  const profile = profiles.find((entry) => entry.name === name);
  if (!profile) throw new Error(name);
  return profile;
};

describe('profileLanguage', () => {
  it("finds ArrHub v1's language copies by their scored format", () => {
    expect(profileLanguage(named('HD-1080p [French]'), formats)).toEqual({
      baseName: 'HD-1080p',
      language: 'French',
    });
    // The format item has no name here, so it is found by id.
    expect(profileLanguage(named('HD-1080p [English]'), formats)).toEqual({
      baseName: 'HD-1080p',
      language: 'English',
    });
    expect(profileLanguage(named('HD-1080p'), formats)).toEqual({ baseName: 'HD-1080p' });
  });

  it('leaves a name in brackets alone without the format', () => {
    const profile = { ...named('Ultra-HD'), name: 'Ultra-HD [Kids]' };
    expect(profileLanguage(profile, formats)).toEqual({ baseName: 'Ultra-HD [Kids]' });
  });
});

describe('languagePreference', () => {
  it('maps what V2 can say, and nothing else', () => {
    expect(languagePreference('English', 'French')).toBe('english_required');
    expect(languagePreference('French', 'French')).toBe('original_preferred');
    expect(languagePreference('French', 'Korean')).toBeUndefined();
    expect(languagePreference('French', undefined)).toBeUndefined();
  });
});
