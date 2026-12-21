import { IndexerIdSchema, ReleaseIdSchema } from '@arrhub/contracts';
import type {
  CallOptions,
  LanguagePreference,
  LanguageSignal,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  MediaFile,
} from '@arrhub/contracts';

/** What the library scan tells the check about a file's title. Never sent to a model. */
export interface LibraryFileContext {
  title: LanguageStageContext['title'];
  preference: LanguagePreference;
}

/**
 * Reads one library file and says what languages it holds, or nothing when it can't tell. Throws
 * when the file can't be read. `libraryFileCheck` builds one from the `DownloadedFileStage`.
 */
export type LibraryFileCheck = (
  file: Pick<MediaFile, 'path' | 'sizeBytes'>,
  context: LibraryFileContext,
  options?: CallOptions,
) => Promise<LanguageSignal | undefined>;

// A library file has no release, and may never have had one, as when it came from Radarr or
// Sonarr. The file check reads only the paths it is given, so it is handed a stand-in.
const noRelease = ReleaseIdSchema.parse('00000000-0000-4000-8000-000000000000');
const noIndexer = IndexerIdSchema.parse('00000000-0000-4000-8000-000000000000');

const standIn = (file: Pick<MediaFile, 'path' | 'sizeBytes'>): LanguageStageRelease => {
  const name = file.path.split(/[\\/]/).at(-1) || file.path;
  return {
    id: noRelease,
    parsed: {
      rawTitle: name,
      alternativeTitles: [],
      seasons: [],
      episodes: [],
      absoluteEpisodes: [],
      complete: false,
      audioLanguages: [],
      subtitleLanguages: [],
      languageTokens: [],
      proper: false,
      repack: false,
    },
    releaseName: name,
    indexerId: noIndexer,
    sizeBytes: file.sizeBytes,
    categories: [],
    attributes: {},
    createdAt: new Date(0).toISOString(),
  };
};

/**
 * Stage 5 on a file already in the library: the `DownloadedFileStage`, given the file's own path.
 * It only reads the file, wherever it is, so files left in an old Radarr or Sonarr folder are read
 * in place.
 */
export const libraryFileCheck =
  (stage: Pick<LanguageStagePlugin, 'evaluate'>): LibraryFileCheck =>
  async (file, { title, preference }, options) => {
    const result = await stage.evaluate(
      standIn(file),
      { title, preference, signals: [], findings: {}, downloadedFiles: [file.path] },
      options,
    );
    return result?.signal;
  };
