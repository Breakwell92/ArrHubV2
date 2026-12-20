import type {
  CallOptions,
  DownloadItem,
  Episode,
  LanguageStageRelease,
  LanguageVerdict,
  Title,
} from '@arrhub/contracts';

/** A file the import is about to put in the library. */
export interface ImportCandidate {
  /** Where the download is, as this server sees it. */
  sourcePath: string;
  destinationPath: string;
  sizeBytes: number;
  /** Empty for anything without episodes. */
  episodes: readonly Episode[];
}

export interface PostImportInput {
  title: Title;
  release: LanguageStageRelease;
  download: DownloadItem;
  files: readonly ImportCandidate[];
}

/** `pause` holds the import, with nothing written to the library, until it is resumed. */
export type PostImportDecision =
  { action: 'continue'; verdict?: LanguageVerdict } | { action: 'pause'; reason: string };

/**
 * Runs once a download has finished and its files are chosen and named, before any is put in the
 * library. The language engine's stage 5 plugs in here in phase 2: it can read the downloaded
 * files, and pause an import whose language is wrong.
 */
export type PostImportHook = (
  input: PostImportInput,
  options?: CallOptions,
) => Promise<PostImportDecision>;

/** Phase 1: every import goes ahead. */
export const continueImport: PostImportHook = () => Promise.resolve({ action: 'continue' });
