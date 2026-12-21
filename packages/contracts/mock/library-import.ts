import type {
  LibraryImportMediaType,
  LibraryImportResult,
  RouteInput,
  Routes,
  TitleId,
  UnmappedFolder,
  UnmappedFolders,
} from '@arrhub/contracts';
import { TitleIdSchema } from '@arrhub/contracts';

type Input<Name extends keyof Routes['libraryImport']> = RouteInput<Routes['libraryImport'][Name]>;

const gb = 1024 ** 3;

// The example library has no anime folder.
const mediaFolders: Partial<Record<LibraryImportMediaType, string>> = {
  film: '/srv/media/Movies',
  series: '/srv/media/TV Shows',
};

const seed = (): Record<LibraryImportMediaType, UnmappedFolder[]> => ({
  film: [
    {
      path: '/srv/media/Movies/Night of the Living Dead (1968)',
      name: 'Night of the Living Dead (1968)',
      title: 'Night of the Living Dead',
      year: 1968,
      videoFiles: 1,
      sizeBytes: Math.round(1.4 * gb),
      match: {
        mediaType: 'film',
        externalIds: { tmdb: '10331' },
        title: 'Night of the Living Dead',
        year: 1968,
      },
    },
    {
      path: '/srv/media/Movies/home videos',
      name: 'home videos',
      title: 'home videos',
      videoFiles: 3,
      sizeBytes: Math.round(0.8 * gb),
    },
  ],
  series: [
    {
      path: '/srv/media/TV Shows/The Lucy Show',
      name: 'The Lucy Show',
      title: 'The Lucy Show',
      videoFiles: 30,
      sizeBytes: 12 * gb,
      match: {
        mediaType: 'series',
        externalIds: { tmdb: '2223', tvdb: '77748' },
        title: 'The Lucy Show',
        year: 1962,
      },
    },
  ],
  anime: [],
});

/**
 * Folders in the example library folders that no title holds. Adding one takes it off the list,
 * until the page reloads. The mock library itself doesn't change.
 */
export const createMockLibraryImport = () => {
  const folders = seed();
  let next = 1;
  const newTitleId = (): TitleId =>
    TitleIdSchema.parse(`7e57f01d-0000-4000-8000-${String(next++).padStart(12, '0')}`);

  return {
    unmapped: ({ query }: Input<'unmapped'>): UnmappedFolders => {
      const mediaFolder = mediaFolders[query.mediaType];
      return {
        ...(mediaFolder !== undefined && { mediaFolder }),
        folders: folders[query.mediaType],
      };
    },
    import: ({ body }: Input<'import'>): LibraryImportResult => ({
      results: body.folders.map(({ path }) => {
        const list = folders[body.mediaType];
        const index = list.findIndex((folder) => folder.path === path);
        const found = list[index];
        if (!found) {
          return {
            path,
            status: 'failed',
            filesRecorded: 0,
            filesSkipped: 0,
            reason: 'It is not a folder in the library folder, or a title already holds it',
          };
        }
        list.splice(index, 1);
        return {
          path,
          status: 'added',
          titleId: newTitleId(),
          filesRecorded: found.videoFiles,
          filesSkipped: 0,
        };
      }),
    }),
  };
};
