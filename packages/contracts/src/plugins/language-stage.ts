import type {
  LanguagePreference,
  LanguageSignal,
  LanguageStage,
  Release,
  Title,
} from '../domain/index.js';
import type { CallOptions } from './common.js';
import type { TorrentFile } from './download-client.js';
import type { IndexerResult } from './indexer.js';

/**
 * A release without its download link, which can hold a passkey. A stage that needs the torrent is
 * constructed with a way to fetch it by release id.
 */
export type LanguageStageRelease = Omit<Release, 'downloadUrl'>;

/** Raw facts a stage found that later stages can use, above all the AI judge. */
export interface LanguageFindings {
  /** Text from the details page. */
  description?: string;
  files?: readonly TorrentFile[];
}

export interface LanguageStageContext {
  /**
   * Comes from the metadata provider, often TMDB. Never put it in a model's input: build the AI
   * judge's prompt from the release, indexer data, file lists and the preference.
   */
  title: Pick<Title, 'mediaType' | 'title' | 'originalTitle' | 'year' | 'originalLanguage'>;
  preference: LanguagePreference;
  /** How many episodes the release should hold. Absent for anything without episodes. */
  expectedEpisodes?: number;
  /** What the indexer's search result said, when it is still known. */
  indexer?: Pick<IndexerResult, 'categories' | 'attributes'>;
  /** From the stages that have already run, in order. */
  signals: readonly LanguageSignal[];
  findings: LanguageFindings;
  /** Absolute paths of the media files. Only set once the release has downloaded. */
  downloadedFiles?: readonly string[];
}

/** A stage can find something useful, such as a file list, without it pointing to a language. */
export interface LanguageStageResult {
  signal?: LanguageSignal;
  findings?: LanguageFindings;
}

/** One stage of the language engine. `LanguageStage` is the domain's name for its id. */
export interface LanguageStagePlugin {
  readonly id: LanguageStage;
  /**
   * Lower runs first. 0 reads what we already have, 1 makes a web request, 2 waits on a torrent,
   * 3 calls the AI, and 4 reads the downloaded file.
   */
  readonly costTier: number;
  /** Returns nothing when it has nothing to say, including when what it needs is missing. */
  evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
    options?: CallOptions,
  ): Promise<LanguageStageResult | undefined>;
}
