import { FakeMetadataProvider } from '@arrhub/contracts/fakes';

/** IGDB as a fake, knowing one made-up game on Switch and PS4. */
export const fakeIgdb = () =>
  new FakeMetadataProvider({
    id: 'igdb',
    entries: [
      {
        title: {
          mediaType: 'game',
          title: 'The Starfall Odyssey',
          year: 2019,
          overview: 'Made up.',
          externalIds: { igdb: '1942' },
          alternativeTitles: ['Starfall Odyssey'],
        },
        platforms: [
          { providerId: '130', platform: 'switch', name: 'Nintendo Switch' },
          { providerId: '48', platform: 'ps4' },
          { providerId: '999', platform: 'other' },
          { providerId: '131', platform: 'switch' },
        ],
      },
    ],
  });
