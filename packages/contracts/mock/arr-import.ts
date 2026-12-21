import type { ArrImportPreview, ArrImportRequest, ArrImportResult } from '@arrhub/contracts';

/** What the mock pretends each app has. A key of "wrong" is refused. */
export const mockArrPreview = ({ connections }: ArrImportRequest): ArrImportPreview => {
  const preview: ArrImportPreview = {
    sources: [],
    titles: [],
    indexers: [],
    qualityProfiles: [],
    mediaFolders: [],
    files: [],
  };
  for (const { app, apiKey } of connections) {
    if (apiKey === 'wrong') {
      preview.sources.push({ app, ok: false, message: 'The API key was refused' });
      continue;
    }
    if (app === 'radarr') {
      preview.sources.push({ app, ok: true, message: 'Radarr 5.14.0.9383, 3 films' });
      preview.titles.push(
        { app, name: 'Paddington in Peru', year: 2024, mediaType: 'film', action: 'add' },
        {
          app,
          name: 'Amélie',
          year: 2001,
          mediaType: 'film',
          action: 'add',
          languagePreference: 'original_preferred',
          reason: 'Language: original preferred',
        },
        {
          app,
          name: 'Arrival',
          year: 2016,
          mediaType: 'film',
          action: 'skip',
          reason: 'Already in the library and up to date',
        },
      );
      preview.qualityProfiles.push(
        {
          name: 'HD-1080p → Films HD-1080p',
          action: 'update',
          reason: 'Replaces the qualities and sizes of the one in ArrHub',
        },
        {
          name: 'HD-1080p [French]',
          action: 'skip',
          reason: "ArrHub v1's language copy: its titles use Films HD-1080p and a language",
        },
      );
      preview.mediaFolders.push({ name: '/media/films', mediaType: 'film', action: 'add' });
      preview.files.push({
        name: 'Paddington in Peru',
        action: 'add',
        reason: '1 file as already downloaded',
      });
    } else if (app === 'sonarr') {
      preview.sources.push({ app, ok: true, message: 'Sonarr 4.0.11.2680, 2 series' });
      preview.titles.push(
        { app, name: 'Slow Horses', year: 2022, mediaType: 'series', action: 'add' },
        {
          app,
          name: 'Frieren: Beyond Journey’s End',
          year: 2023,
          mediaType: 'anime',
          action: 'skip',
          reason: 'Anime comes from AniList in ArrHub: add it there',
        },
      );
      preview.qualityProfiles.push({
        name: 'HD-1080p → Series HD-1080p',
        action: 'skip',
        reason: 'Already up to date',
      });
      preview.mediaFolders.push({ name: '/media/series', mediaType: 'series', action: 'add' });
    } else {
      preview.sources.push({ app, ok: true, message: 'Prowlarr 1.28.2.4885, 3 indexers' });
      preview.indexers.push(
        {
          name: 'The Pirate Bay',
          action: 'update',
          reason: 'Takes on whether it is on, and its priority',
        },
        {
          name: '1337x',
          action: 'skip',
          reason: 'ArrHub has no definition for it, and won’t search through Prowlarr',
        },
        {
          name: 'A private tracker',
          action: 'skip',
          reason: 'Private: add it by hand with your own account',
        },
      );
    }
  }
  return preview;
};

/** Counts what the preview would add and update. The mock's library stays as it is. */
export const mockArrResult = (preview: ArrImportPreview): ArrImportResult => {
  const kinds = ['titles', 'indexers', 'qualityProfiles', 'mediaFolders', 'files'] as const;
  const count = (action: 'add' | 'update') =>
    Object.fromEntries(
      kinds.map((kind) => [kind, preview[kind].filter((item) => item.action === action).length]),
    ) as ArrImportResult['added'];
  return { added: count('add'), updated: count('update'), failed: [] };
};
