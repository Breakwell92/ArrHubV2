import { LanguageCodeSchema } from '@arrhub/contracts';
import type {
  EnglishSubtitles,
  FileSubtitles,
  MediaFile,
  MediaFileId,
  MediaInfo,
  SubtitleSearch,
  Title,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { effectivePreference } from '@arrhub/language';
import {
  findSidecars,
  hasEnglishSidecar,
  needsEnglishSubtitles,
  nextSearchAt,
  openLibraryFile,
  OpenSubtitlesError,
  retryAfterFailure,
  SubtitleFinder,
} from '@arrhub/media-files';
import type { Sidecar, SubtitleTarget } from '@arrhub/media-files';
import type { FastifyBaseLogger } from 'fastify';
import { readLanguageSettings } from '../language/settings.js';
import { SearchRecords } from './records.js';

export interface SubtitleServiceOptions {
  database: Database;
  /** Read per call: the saved media folders count too. */
  mediaRoots: () => readonly string[];
  /** Undefined while there is no OpenSubtitles key and account. */
  finder: SubtitleFinder | undefined;
  /** Reads a file's tracks. Rejects when it can't, such as without ffprobe. */
  probe: (path: string) => Promise<MediaInfo>;
  log: FastifyBaseLogger;
  now?: () => Date;
}

const isEnglish = (code: string | undefined) => code?.split('-')[0] === 'en';

/** What the language check after the download read from the file itself, if it ran. */
const fileSignalOf = (file: MediaFile) =>
  file.verdict?.signals.find(({ stage }) => stage === 'downloaded_file_check');

/** A file a search can't be made for. The message is safe to show. */
export class SubtitleSearchRefused extends Error {
  override readonly name = 'SubtitleSearchRefused';
}

/**
 * English subtitles for library files: what each file has, the search after import and on a
 * schedule, and the search a person asks for. Searches run one at a time.
 */
export class SubtitleService {
  readonly #options: SubtitleServiceOptions;
  readonly #records: SearchRecords;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: SubtitleServiceOptions) {
    this.#options = options;
    this.#records = new SearchRecords(options.database.settings);
  }

  get #now(): Date {
    return this.#options.now?.() ?? new Date();
  }

  get enabled(): boolean {
    return this.#options.finder !== undefined;
  }

  /** What a file has, from its name's neighbours and the language check, without reading it. */
  async describe(file: MediaFile, title?: Title): Promise<FileSubtitles> {
    const owner = title ?? this.#options.database.titles.get(file.titleId);
    const sidecars = await findSidecars(file.path);
    const english = this.#englishOf(file, sidecars);
    const search = this.#records.get(file.id);
    return {
      fileId: file.id,
      english,
      needed: owner !== undefined && this.#needed(file, owner, english),
      sidecars: sidecars.map(({ fileName, language, forced, hearingImpaired, playable }) => {
        const code = LanguageCodeSchema.safeParse(language);
        return {
          fileName,
          ...(code.success && { language: code.data }),
          forced,
          hearingImpaired,
          playable,
        };
      }),
      ...(search && { search }),
    };
  }

  #englishOf(file: MediaFile, sidecars: readonly Sidecar[]): EnglishSubtitles {
    if (hasEnglishSidecar(sidecars)) return 'beside';
    const signal = fileSignalOf(file);
    if (signal) return signal.subtitleLanguages.some(isEnglish) ? 'inside' : 'none';
    // Only a claim, from before the download.
    return file.verdict?.subtitleLanguages.some(isEnglish) ? 'inside' : 'unknown';
  }

  #needed(file: MediaFile, title: Title, english: EnglishSubtitles): boolean {
    const settings = readLanguageSettings(this.#options.database);
    const audio = fileSignalOf(file)?.audioLanguages ?? file.verdict?.audioLanguages ?? [];
    return needsEnglishSubtitles({
      preference: effectivePreference(title, settings),
      ...(title.originalLanguage !== undefined && { originalLanguage: title.originalLanguage }),
      audioLanguages: audio,
      hasEnglishSubtitles: english === 'inside' || english === 'beside',
    });
  }

  /**
   * Searches for a file now, after any search already running. `automatic` searches skip a file
   * that no longer needs subtitles. A person's search runs whatever its preference.
   */
  find(
    fileId: MediaFileId,
    { automatic = false, signal }: { automatic?: boolean; signal?: AbortSignal } = {},
  ): Promise<SubtitleSearch | undefined> {
    const run = this.#queue.then(() => this.#find(fileId, automatic, signal));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #find(
    fileId: MediaFileId,
    automatic: boolean,
    signal: AbortSignal | undefined,
  ): Promise<SubtitleSearch | undefined> {
    const { database, finder, log } = this.#options;
    if (!finder) throw new SubtitleSearchRefused('Subtitles need an OpenSubtitles key');
    const file = database.files.get(fileId);
    const title = file && database.titles.get(file.titleId);
    if (!file || !title) {
      this.#records.delete([fileId]);
      return undefined;
    }
    const described = await this.describe(file, title);
    if (automatic && !described.needed) {
      // Nothing to do any more, such as after English subtitles were added by hand.
      const previous = this.#records.get(fileId);
      if (previous?.nextAttemptAt !== undefined) {
        const rest = { ...previous };
        delete rest.nextAttemptAt;
        this.#records.set(fileId, rest);
      }
      return previous;
    }
    // Never written outside the media folders.
    try {
      const opened = await openLibraryFile(file.path, this.#options.mediaRoots());
      await opened.handle.close();
    } catch (error) {
      log.warn({ fileId, err: error }, 'subtitles were not searched for a file');
      throw new SubtitleSearchRefused('The file is not in a media folder that can be read');
    }

    const now = this.#now;
    const attempts = this.#records.get(fileId)?.attempts ?? 0;
    const record = (search: Omit<SubtitleSearch, 'at' | 'attempts'>, count: number) => {
      const saved: SubtitleSearch = { ...search, at: now.toISOString(), attempts: count };
      this.#records.set(fileId, saved);
      return saved;
    };

    if (await this.#englishInside(file.path, described.english)) {
      return record({ status: 'present' }, 0);
    }
    try {
      const outcome = await finder.find(this.#targetOf(file, title), {
        ...(signal && { signal }),
      });
      if (outcome.status === 'present') return record({ status: 'present' }, 0);
      if (outcome.status === 'saved') {
        log.info(
          { fileId, subtitle: outcome.sidecar.fileName, hashMatch: outcome.hashMatch },
          'english subtitles were saved',
        );
        return record({ status: 'saved', fileName: outcome.sidecar.fileName }, 0);
      }
      const count = attempts + 1;
      const next = described.needed ? nextSearchAt(count, now) : undefined;
      log.info({ fileId, attempts: count }, 'no english subtitles were found');
      return record(
        { status: 'not_found', ...(next && { nextAttemptAt: next.toISOString() }) },
        count,
      );
    } catch (error) {
      if (signal?.aborted) throw error;
      const message =
        error instanceof OpenSubtitlesError ? error.message : 'The subtitle could not be saved';
      log.warn({ fileId, err: error }, 'the subtitle search failed');
      const next = described.needed
        ? retryAfterFailure(now, error instanceof OpenSubtitlesError ? error.retryAt : undefined)
        : undefined;
      return record(
        { status: 'failed', message, ...(next && { nextAttemptAt: next.toISOString() }) },
        attempts,
      );
    }
  }

  /** Whether the file holds English subtitles, read with ffprobe when the check didn't say. */
  async #englishInside(path: string, english: EnglishSubtitles): Promise<boolean> {
    if (english === 'inside') return true;
    if (english !== 'unknown') return false;
    try {
      const info = await this.#options.probe(path);
      return info.subtitles.some(({ language }) => isEnglish(language));
    } catch {
      // Without ffprobe, search all the same. A spare subtitle does no harm.
      return false;
    }
  }

  #targetOf(file: MediaFile, title: Title): SubtitleTarget {
    const episode = file.episodeIds
      .map((id) => this.#options.database.episodes.get(id))
      .find((found) => found !== undefined);
    const { imdb, tmdb } = title.externalIds;
    return {
      path: file.path,
      kind: title.mediaType === 'film' ? 'film' : 'episode',
      ...(imdb !== undefined && { imdbId: imdb }),
      ...(tmdb !== undefined && { tmdbId: tmdb }),
      title: title.title,
      ...(title.year !== undefined && { year: title.year }),
      ...(episode && {
        seasonNumber: episode.seasonNumber,
        episodeNumber: episode.episodeNumber,
      }),
    };
  }

  /** After an import: searches for each new file that needs English subtitles. */
  async afterImport(destinationPaths: readonly string[], signal?: AbortSignal): Promise<void> {
    if (!this.enabled) return;
    for (const path of destinationPaths) {
      const file = this.#options.database.files.findByPath(path);
      if (!file) continue;
      const title = this.#options.database.titles.get(file.titleId);
      if (!title || !(await this.describe(file, title)).needed) continue;
      await this.find(file.id, { automatic: true, ...(signal && { signal }) });
    }
  }

  /** Searches again for each file whose time has come. Forgets files that are gone. */
  async retryDue(signal?: AbortSignal): Promise<void> {
    if (!this.enabled) return;
    const gone = Object.keys(this.#records.all()).filter(
      (id) => this.#options.database.files.get(id as MediaFileId) === undefined,
    );
    this.#records.delete(gone);
    for (const fileId of this.#records.due(this.#now)) {
      if (signal?.aborted) return;
      await this.find(fileId, { automatic: true, ...(signal && { signal }) });
    }
  }
}
