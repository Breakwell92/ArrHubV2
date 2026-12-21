import type {
  AttentionItem,
  Episode,
  LanguageCode,
  LanguagePreference,
  LanguageSettings,
  LanguageVerdict,
  LibraryScanStatus,
  MediaFile,
  MediaFileId,
  SearchTarget,
  ServerEvent,
  Title,
  TitleId,
} from '@arrhub/contracts';
import type { z } from 'zod';
import { decide } from '../preference-match/decision.js';
import { effectivePreference } from '../preferences/preferences.js';
import { mergeSignals } from '../verdict/merge.js';
import type { LibraryFileCheck } from './file-check.js';
import {
  acceptedFilesKey,
  AcceptedFilesSchema,
  libraryScanKey,
  LibraryScanStateSchema,
} from './state.js';
import type { AcceptedFiles, CurrentTitle, LibraryRun, LibraryScanState } from './state.js';
import { sleep as realSleep } from './throttle.js';
import type { Sleep } from './throttle.js';

/** What the scan reads and writes. `Database` from `@arrhub/db` fits. It has no way to delete. */
export interface LibraryScanStore {
  titles: { list(): Title[]; get(id: TitleId): Title | undefined };
  episodes: {
    listByTitle(titleId: TitleId): Pick<Episode, 'id' | 'seasonNumber' | 'episodeNumber'>[];
  };
  files: {
    listByTitle(titleId: TitleId): MediaFile[];
    /** Only the verdict is ever written. */
    update(id: MediaFileId, patch: { verdict: LanguageVerdict }): unknown;
  };
  settings: {
    get<Schema extends z.ZodType>(key: string, schema: Schema): z.output<Schema> | undefined;
    set(key: string, value: object): void;
  };
}

type NewAttention = Omit<
  AttentionItem,
  'id' | 'resolved' | 'resolvedAt' | 'createdAt' | 'updatedAt'
>;

export interface LibraryScanDeps {
  store: LibraryScanStore;
  /** Stage 5 on one file. See `libraryFileCheck`. */
  check: LibraryFileCheck;
  settings(): LanguageSettings;
  /** Titles waiting for a re-check, kept over restarts. A re-check reads every file again. */
  rechecks: {
    next(): TitleId | undefined;
    finish(titleId: TitleId): void;
    count(): number;
  };
  /**
   * Needs attention. `raise` adds or refreshes the title's open `library_mismatch` item, and
   * `resolve` resolves it, once none of the title's files is wrong.
   */
  attention: {
    raise(input: NewAttention, details?: { titleName?: string }): unknown;
    resolve(titleId: TitleId): void;
  };
  events: { publish(event: ServerEvent): void };
  /** The pause between two files that are read. 5 seconds by default. */
  pauseMs?: number;
  /** How often the whole library is scanned. A week by default. */
  everyMs?: number;
  sleep?: Sleep;
  now?: () => Date;
  log?: {
    info(details: object, message: string): void;
    warn(details: object, message: string): void;
  };
}

export const defaultPauseMs = 5_000;
export const defaultScanEveryMs = 7 * 24 * 60 * 60_000;

const fileCheck = 'downloaded_file_check';

const displayNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
const list = (codes: readonly LanguageCode[]) => {
  const names = codes.map((code) => displayNames.of(code) ?? code);
  return names.length <= 1
    ? (names[0] ?? 'no')
    : `${names.slice(0, -1).join(', ')} and ${String(names.at(-1))}`;
};

const wanted: Record<Exclude<LanguagePreference, 'any'>, string> = {
  english_required: 'English audio',
  english_preferred: 'English audio, or the original audio with English subtitles',
  original_preferred: 'the original audio with English subtitles',
};

/** Such as "has Japanese audio and no subtitles, but English audio is wanted". */
const describe = (verdict: LanguageVerdict, preference: Exclude<LanguagePreference, 'any'>) =>
  `has ${list(verdict.audioLanguages)} audio and ${
    verdict.subtitleLanguages.length > 0
      ? `${list(verdict.subtitleLanguages)} subtitles`
      : 'no subtitles'
  }, but ${wanted[preference]} is wanted`;

const two = (value: number) => String(value).padStart(2, '0');

/**
 * Runs stage 5 over files already in the library, and asks about the ones in the wrong language.
 *
 * - One file at a time, with a pause between files that are read. The speech model is throttled
 *   apart, by `throttleSpeech`, where the check is built.
 * - Its place is kept in the settings after every file, so a restart carries on from there.
 * - Every file read gets its verdict stored. A file that fails its title's preference raises the
 *   title's `library_mismatch` item, unless the user chose to keep it.
 * - It only reads files, and writes nothing but verdicts and its own settings. It never moves,
 *   renames or deletes a file, so files left in an old Radarr or Sonarr folder stay where they are.
 *
 * A whole-library scan reads only files that have never been through the file check, and judges
 * the rest by their stored verdict against today's preference. A re-check reads every file again.
 */
export class LibraryScan {
  readonly #deps: LibraryScanDeps;
  #active: Promise<void> | undefined;
  #running = false;
  /** Whether a file has been read in this run, so the next one waits first. */
  #readOne = false;

  constructor(deps: LibraryScanDeps) {
    this.#deps = deps;
  }

  get #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  /**
   * Re-checks waiting titles, then carries on with the whole-library scan, or starts one when it is
   * due. Returns once there is nothing left to do. A second call while one runs joins it.
   */
  run(options: { signal?: AbortSignal } = {}): Promise<void> {
    if (this.#active) return this.#active;
    // Set first: the loop reads its first file before `run` returns.
    this.#running = true;
    this.#active = this.#loop(options.signal).finally(() => {
      this.#active = undefined;
      this.#running = false;
      this.#readOne = false;
    });
    return this.#active;
  }

  /** Asks for a scan of the whole library at the next run, or carries on with the one under way. */
  requestLibraryScan(): void {
    const state = this.#read();
    if (!state.run) this.#write({ ...state, requested: true });
  }

  status(): LibraryScanStatus {
    const state = this.#read();
    const running = this.#running;
    return {
      running,
      ...(state.run && {
        library: {
          checked: state.run.checked,
          total: state.run.total,
          mismatches: state.run.mismatches,
          failed: state.run.failed,
          startedAt: state.run.startedAt,
        },
      }),
      ...(running && state.current && { titleId: state.current.titleId }),
      waitingTitles: this.#deps.rechecks.count(),
      ...(state.lastFinishedAt && { lastFinishedAt: state.lastFinishedAt }),
    };
  }

  /**
   * The title's files that fail its preference by their stored file check, leaving out the ones
   * the user kept.
   */
  mismatches(titleId: TitleId): MediaFile[] {
    const { store } = this.#deps;
    const title = store.titles.get(titleId);
    if (!title) return [];
    const preference = effectivePreference(title, this.#deps.settings());
    const accepted = this.#accepted();
    return store.files
      .listByTitle(titleId)
      .filter(
        (file) =>
          this.#fails(title, file, preference) &&
          !accepted.some(
            ({ mediaFileId, sizeBytes }) => mediaFileId === file.id && sizeBytes === file.sizeBytes,
          ),
      );
  }

  /** "Keep": the title's wrong files stay, and no scan asks about them again. Returns them. */
  keep(titleId: TitleId): MediaFile[] {
    const files = this.mismatches(titleId);
    if (files.length === 0) return files;
    const acceptedAt = this.#now.toISOString();
    const kept = new Set(files.map(({ id }) => id));
    this.#deps.store.settings.set(acceptedFilesKey, [
      ...this.#accepted().filter(({ mediaFileId }) => !kept.has(mediaFileId)),
      ...files.map((file) => ({ mediaFileId: file.id, sizeBytes: file.sizeBytes, acceptedAt })),
    ]);
    return files;
  }

  /**
   * What "search for a replacement" searches for: each wrong episode, or the film. The files stay
   * until a replacement is imported.
   */
  replacementTargets(titleId: TitleId): SearchTarget[] {
    const files = this.mismatches(titleId);
    if (files.length === 0) return [];
    const episodeIds = [...new Set(files.flatMap(({ episodeIds }) => episodeIds))];
    if (episodeIds.length === 0) return [{ titleId }];
    return episodeIds.map((episodeId) => ({ titleId, episodeId }));
  }

  async #loop(signal: AbortSignal | undefined): Promise<void> {
    for (;;) {
      signal?.throwIfAborted();
      const current = this.#read().current ?? this.#nextTitle();
      if (!current) return;
      await this.#scanTitle(current, signal);
      const state = this.#read();
      if (current.reason === 'recheck') this.#deps.rechecks.finish(current.titleId);
      this.#write({
        ...state,
        current: undefined,
        ...(current.reason === 'library' &&
          state.run && { run: { ...state.run, after: current.titleId } }),
      });
    }
  }

  /** A title waiting for a re-check first, then the library scan's next title. */
  #nextTitle(): CurrentTitle | undefined {
    const recheck = this.#deps.rechecks.next();
    let state = this.#read();
    if (recheck) {
      const current: CurrentTitle = { titleId: recheck, reason: 'recheck', done: [] };
      this.#write({ ...state, current });
      return current;
    }
    if (!state.run) {
      if (!this.#due(state)) return undefined;
      state = this.#start(state);
    }
    const { after } = state.run ?? {};
    const next = this.#deps.store.titles
      .list()
      .map(({ id }) => id)
      .sort()
      .find((id) => after === undefined || id > after);
    if (!next) {
      const { run } = state;
      this.#write({ lastFinishedAt: this.#now.toISOString() });
      this.#deps.log?.info({ ...run }, 'the library scan finished');
      return undefined;
    }
    const current: CurrentTitle = { titleId: next, reason: 'library', done: [] };
    this.#write({ ...state, current });
    return current;
  }

  #due(state: LibraryScanState): boolean {
    if (state.requested || state.lastFinishedAt === undefined) return true;
    const everyMs = this.#deps.everyMs ?? defaultScanEveryMs;
    return this.#now.getTime() - Date.parse(state.lastFinishedAt) >= everyMs;
  }

  #start(state: LibraryScanState): LibraryScanState {
    const { store } = this.#deps;
    const total = store.titles
      .list()
      .reduce((sum, { id }) => sum + store.files.listByTitle(id).length, 0);
    const run: LibraryRun = {
      startedAt: this.#now.toISOString(),
      checked: 0,
      total,
      mismatches: 0,
      failed: 0,
    };
    const next: LibraryScanState = {
      run,
      ...(state.lastFinishedAt && { lastFinishedAt: state.lastFinishedAt }),
    };
    this.#write(next);
    this.#deps.log?.info({ total }, 'the library scan started');
    return next;
  }

  async #scanTitle(current: CurrentTitle, signal: AbortSignal | undefined): Promise<void> {
    const { store, attention } = this.#deps;
    const title = store.titles.get(current.titleId);
    if (!title) return;
    const preference = effectivePreference(title, this.#deps.settings());
    const done = new Set(current.done);
    for (const file of store.files.listByTitle(title.id)) {
      if (done.has(file.id)) continue;
      signal?.throwIfAborted();
      const outcome =
        preference === 'any'
          ? 'skipped'
          : await this.#checkFile(title, file, preference, current.reason === 'recheck', signal);
      done.add(file.id);
      const state = this.#read();
      const run =
        current.reason === 'library' && state.run
          ? {
              ...state.run,
              checked: state.run.checked + 1,
              failed: state.run.failed + (outcome === 'failed' ? 1 : 0),
            }
          : state.run;
      this.#write({ ...state, ...(run && { run }), current: { ...current, done: [...done] } });
    }

    const wrong = this.mismatches(title.id);
    if (current.reason === 'library') {
      const state = this.#read();
      if (state.run) {
        this.#write({
          ...state,
          run: { ...state.run, mismatches: state.run.mismatches + wrong.length },
        });
      }
    }
    const [first] = wrong;
    if (!first?.verdict || preference === 'any') {
      attention.resolve(title.id);
      return;
    }
    attention.raise(
      {
        titleId: title.id,
        kind: 'library_mismatch',
        message: this.#message(title, wrong, first, first.verdict, preference),
        confidence: first.verdict.confidence,
        verdict: first.verdict,
        offers: [],
      },
      { titleName: title.title },
    );
  }

  /** Reads the file unless it was checked before, and stores what it holds. */
  async #checkFile(
    title: Title,
    file: MediaFile,
    preference: LanguagePreference,
    force: boolean,
    signal: AbortSignal | undefined,
  ): Promise<'read' | 'skipped' | 'failed'> {
    const { check, store, events, log } = this.#deps;
    if (!force && file.verdict?.decidingStage === fileCheck) return 'skipped';
    if (this.#readOne)
      await (this.#deps.sleep ?? realSleep)(this.#deps.pauseMs ?? defaultPauseMs, signal);
    this.#readOne = true;
    let found;
    try {
      found = await check(
        file,
        {
          // Only for the stage's own use: it never reaches a model.
          title: {
            mediaType: title.mediaType,
            title: title.title,
            ...(title.originalTitle !== undefined && { originalTitle: title.originalTitle }),
            ...(title.year !== undefined && { year: title.year }),
            ...(title.originalLanguage !== undefined && {
              originalLanguage: title.originalLanguage,
            }),
          },
          preference,
        },
        signal ? { signal } : {},
      );
    } catch (error) {
      signal?.throwIfAborted();
      log?.warn({ err: error, mediaFileId: file.id }, 'a library file could not be read');
      return 'failed';
    }
    if (!found) return 'read';
    // The earlier stages' signals stay, but the file check decides.
    const earlier = (file.verdict?.signals ?? []).filter(({ stage }) => stage !== fileCheck);
    const verdict = mergeSignals([...earlier, found], this.#now.toISOString());
    if (!verdict) return 'read';
    store.files.update(file.id, { verdict });
    const { match } = decide(verdict, preference, {
      threshold: this.#deps.settings().confidenceThreshold,
      originalLanguage: title.originalLanguage,
    });
    events.publish({
      type: 'language_check',
      titleId: title.id,
      fileId: file.id,
      passed: match !== 'no_match',
      verdict,
    });
    return 'read';
  }

  #fails(title: Title, file: MediaFile, preference: LanguagePreference): boolean {
    const { verdict } = file;
    if (preference === 'any' || verdict?.decidingStage !== fileCheck) return false;
    return (
      decide(verdict, preference, {
        threshold: this.#deps.settings().confidenceThreshold,
        originalLanguage: title.originalLanguage,
      }).match === 'no_match'
    );
  }

  /**
   * Such as "2 files in the library don't meet the language preference. S01E03: the file has ...".
   * Names episodes by number, never by the file's path, which is made from the title's metadata.
   */
  #message(
    title: Title,
    wrong: readonly MediaFile[],
    first: MediaFile,
    verdict: LanguageVerdict,
    preference: Exclude<LanguagePreference, 'any'>,
  ): string {
    const episodes = this.#deps.store.episodes.listByTitle(title.id);
    const labels = first.episodeIds.flatMap((id) => {
      const episode = episodes.find((one) => one.id === id);
      return episode ? [`S${two(episode.seasonNumber)}E${two(episode.episodeNumber)}`] : [];
    });
    const subject = labels.length > 0 ? `${labels.join(', ')}: the file` : 'The file';
    const opening =
      wrong.length === 1
        ? "A file in the library doesn't meet the language preference."
        : `${String(wrong.length)} files in the library don't meet the language preference.`;
    const unsure =
      decide(verdict, preference, {
        threshold: this.#deps.settings().confidenceThreshold,
        originalLanguage: title.originalLanguage,
      }).action === 'hold'
        ? '. The check is unsure'
        : '';
    return `${opening} ${subject} ${describe(verdict, preference)}${unsure}`;
  }

  #read(): LibraryScanState {
    return this.#deps.store.settings.get(libraryScanKey, LibraryScanStateSchema) ?? {};
  }

  #write(state: LibraryScanState): void {
    // Undefined fields are left out, so the stored value parses again.
    const value = Object.fromEntries(Object.entries(state).filter(([, one]) => one !== undefined));
    this.#deps.store.settings.set(libraryScanKey, LibraryScanStateSchema.parse(value));
  }

  #accepted(): AcceptedFiles {
    return this.#deps.store.settings.get(acceptedFilesKey, AcceptedFilesSchema) ?? [];
  }
}
