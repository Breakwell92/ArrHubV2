import type {
  AttentionItem,
  CallOptions,
  DownloadItem,
  GrabId,
  HistoryEvent,
  IndexerId,
  LanguageCode,
  LanguagePreference,
  LanguageSettings,
  LanguageVerdict,
  LanguageStageRelease,
  ReleaseId,
  SearchRelease,
  ServerEvent,
  Title,
  TitleId,
} from '@arrhub/contracts';
import type { JudgeContext } from '../../pipeline/pipeline.js';
import { decide } from '../../preference-match/decision.js';
import { effectivePreference } from '../../preferences/preferences.js';
import { mergeSignals } from '../../verdict/merge.js';

/**
 * What the importer's post-import hook is given. It has the same shape as `PostImportInput` from
 * `@arrhub/importer`, which this package can't import, as the importer depends on it.
 */
export interface PostCheckInput {
  title: Title;
  release: LanguageStageRelease;
  download: Pick<DownloadItem, 'id' | 'grabId' | 'torrentName'>;
  /** `sourcePath` is the downloaded file, before it is put in the library. */
  files: readonly { sourcePath: string }[];
}

/** The same shape as the importer's `PostImportDecision`. */
export type PostCheckDecision =
  { action: 'continue'; verdict?: LanguageVerdict } | { action: 'pause'; reason: string };

/**
 * A release group's or indexer's claim, checked against the file. `LanguageReputation` counts these.
 * `claimed` is the verdict before the file was read, undefined when there was none.
 */
export interface PostCheckOutcome {
  correct: boolean;
  titleId: TitleId;
  releaseId: ReleaseId;
  grabId: GrabId;
  releaseName: string;
  releaseGroup?: string;
  indexerId: IndexerId;
  claimed?: LanguageVerdict;
  found: LanguageVerdict;
  /** What the claim was read from: the release's parsed name, and the title it is for. */
  release: LanguageStageRelease;
  title: Pick<Title, 'mediaType' | 'originalLanguage'>;
}

type NewAttention = Omit<
  AttentionItem,
  'id' | 'resolved' | 'resolvedAt' | 'createdAt' | 'updatedAt'
>;

/** What the check writes. `Database` from `@arrhub/db` fits. */
export interface PostCheckStore {
  attention: {
    create(input: NewAttention): AttentionItem;
    listOpen(titleId?: TitleId): AttentionItem[];
    countOpen(): number;
  };
  history: { add(input: Omit<HistoryEvent, 'id' | 'createdAt'>): HistoryEvent };
}

export interface PostDownloadCheckDeps {
  /** A `LanguagePipeline` holding the `DownloadedFileStage`, with the releases' verdict store. */
  judge(
    release: LanguageStageRelease,
    context: JudgeContext,
    options?: CallOptions,
  ): Promise<LanguageVerdict | undefined>;
  settings(): LanguageSettings;
  store: PostCheckStore;
  events: { publish(event: ServerEvent): void };
  /**
   * Blocklists the grab's release and starts a search again, so a replacement can arrive. It must
   * keep the torrent and its files, for "keep anyway". The server passes the failure handler's
   * `failRelease` with `keepTorrent`.
   */
  blocklistAndSearch(grabId: GrabId, reason: string, options?: CallOptions): Promise<void>;
  /**
   * Hears every checked claim, right or wrong. The server passes it to the language reputation
   * (`LanguageReputation.record`).
   */
  recordOutcome?: (outcome: PostCheckOutcome) => void;
  log?: {
    info(details: object, message: string): void;
    warn(details: object, message: string): void;
  };
}

const fileCheck = 'downloaded_file_check';

const displayNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
const nameOf = (code: LanguageCode) => displayNames.of(code) ?? code;
const list = (codes: readonly LanguageCode[]) => {
  const names = codes.map(nameOf);
  return names.length <= 1
    ? (names[0] ?? 'no')
    : `${names.slice(0, -1).join(', ')} and ${String(names.at(-1))}`;
};

const wanted: Record<Exclude<LanguagePreference, 'any'>, string> = {
  english_required: 'English audio',
  english_preferred: 'English audio, or the original audio with English subtitles',
  original_preferred: 'the original audio with English subtitles',
};

/** Such as "The file has Japanese audio and no subtitles, but English audio is wanted". */
function describe(verdict: LanguageVerdict, preference: LanguagePreference): string {
  const has = `The file has ${list(verdict.audioLanguages)} audio and ${
    verdict.subtitleLanguages.length > 0
      ? `${list(verdict.subtitleLanguages)} subtitles`
      : 'no subtitles'
  }`;
  return preference === 'any' ? has : `${has}, but ${wanted[preference]} is wanted`;
}

/** The release as Needs attention shows it. */
function shown(release: LanguageStageRelease, verdict: LanguageVerdict): SearchRelease {
  const copy: Partial<LanguageStageRelease> = { ...release };
  delete copy.guid;
  delete copy.categories;
  delete copy.attributes;
  return { ...(copy as SearchRelease), verdict, languageMatch: 'no_match' };
}

const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'something went wrong';

/**
 * Stage 5 at import: runs the post-download check on the files the importer is about to put in the
 * library, and decides whether the import goes on.
 *
 * - Right, or nothing to say: the import continues, and the verdict is stored on the files.
 * - Wrong and sure: the import pauses, the release is blocklisted and a search starts again, the
 *   group's mistake is recorded, and Needs attention offers "search again" or "keep anyway". The
 *   torrent and its files stay until the person chooses.
 * - Wrong but unsure: the import pauses and Needs attention asks, with nothing removed.
 *
 * It never throws, except when aborted: a check that can't run lets the import go on, so a missing
 * ffprobe or a speech model that is switched off never blocks imports.
 */
export class PostDownloadCheck {
  readonly #deps: PostDownloadCheckDeps;

  constructor(deps: PostDownloadCheckDeps) {
    this.#deps = deps;
  }

  async run(input: PostCheckInput, options?: CallOptions): Promise<PostCheckDecision> {
    const { title, release, download, files } = input;
    const settings = this.#deps.settings();
    const preference = effectivePreference(title, settings);
    let verdict: LanguageVerdict | undefined;
    try {
      verdict = await this.#deps.judge(
        release,
        {
          // Only for the stages' own use: no stage sends the title to a model.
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
          downloadedFiles: files.map(({ sourcePath }) => sourcePath),
        },
        options,
      );
    } catch (error) {
      options?.signal?.throwIfAborted();
      this.#deps.log?.warn(
        { err: error, releaseId: release.id },
        'the post-download language check could not run',
      );
      return { action: 'continue' };
    }
    if (!verdict) return { action: 'continue' };
    if (verdict.decidingStage !== fileCheck) return { action: 'continue', verdict };

    const decision = decide(verdict, preference, {
      threshold: settings.confidenceThreshold,
      originalLanguage: title.originalLanguage,
    });
    if (decision.match !== 'no_match') {
      this.#passed(input, verdict);
      return { action: 'continue', verdict };
    }
    const reason = describe(verdict, preference);
    if (decision.action === 'hold') {
      return this.#unsure(input, verdict, reason);
    }
    return this.#wrong(input, verdict, reason, options, download.grabId);
  }

  #passed(input: PostCheckInput, verdict: LanguageVerdict): void {
    const { title, release, download } = input;
    const { store, events } = this.#deps;
    store.history.add({
      type: 'language_check_passed',
      titleId: title.id,
      releaseId: release.id,
      grabId: download.grabId,
      message: `${release.releaseName}: ${describe(verdict, 'any')}`,
    });
    events.publish({
      type: 'language_check',
      titleId: title.id,
      releaseId: release.id,
      passed: true,
      verdict,
    });
    this.#record(input, verdict, true);
  }

  /** The file seems wrong, but not surely: hold it for a choice, and remove nothing. */
  #unsure(input: PostCheckInput, verdict: LanguageVerdict, reason: string): PostCheckDecision {
    const { title, release, download } = input;
    const message = `${reason}. The check is unsure, so the import waits for a choice`;
    this.#deps.store.history.add({
      type: 'language_check_failed',
      titleId: title.id,
      releaseId: release.id,
      grabId: download.grabId,
      message: `${release.releaseName}: ${message}`,
    });
    this.#announce(input, verdict, message);
    return { action: 'pause', reason: message };
  }

  async #wrong(
    input: PostCheckInput,
    verdict: LanguageVerdict,
    reason: string,
    options: CallOptions | undefined,
    grabId: GrabId,
  ): Promise<PostCheckDecision> {
    const { title, release } = input;
    const { store, log } = this.#deps;
    let message = `${reason}. Blocklisted, and searching again`;
    try {
      await this.#deps.blocklistAndSearch(grabId, reason, options);
    } catch (error) {
      options?.signal?.throwIfAborted();
      log?.warn({ err: error, grabId }, 'a wrong-language release was not failed');
      message = `${reason}. It could not be blocklisted: ${messageOf(error)}`;
    }
    const group = release.parsed.releaseGroup;
    store.history.add({
      type: 'language_check_failed',
      titleId: title.id,
      releaseId: release.id,
      grabId,
      message: `${release.releaseName}: ${reason}${group ? `. Wrong claim by ${group}` : ''}`,
    });
    this.#record(input, verdict, false);
    this.#announce(input, verdict, message);
    log?.info({ releaseId: release.id, grabId }, reason);
    return { action: 'pause', reason: message };
  }

  /** Raises one Needs attention item for the release, and says the check failed. */
  #announce(input: PostCheckInput, verdict: LanguageVerdict, message: string): void {
    const { title, release } = input;
    const { store, events } = this.#deps;
    events.publish({
      type: 'language_check',
      titleId: title.id,
      releaseId: release.id,
      passed: false,
      verdict,
    });
    const open = store.attention
      .listOpen(title.id)
      .some((item) => item.kind === 'failed_check' && item.releaseId === release.id);
    if (open) return;
    const item = store.attention.create({
      titleId: title.id,
      kind: 'failed_check',
      releaseId: release.id,
      message,
      confidence: verdict.confidence,
      verdict,
      offers: [],
    });
    events.publish({
      type: 'attention_added',
      item: { ...item, titleName: title.title, releases: [shown(release, verdict)] },
      openCount: store.attention.countOpen(),
    });
  }

  #record(input: PostCheckInput, found: LanguageVerdict, correct: boolean): void {
    const { recordOutcome, log } = this.#deps;
    if (!recordOutcome) return;
    const { title, release, download } = input;
    const before = found.signals.filter(({ stage }) => stage !== fileCheck);
    const claimed = mergeSignals(before, found.checkedAt);
    const group = release.parsed.releaseGroup;
    try {
      recordOutcome({
        correct,
        titleId: title.id,
        releaseId: release.id,
        grabId: download.grabId,
        releaseName: release.releaseName,
        ...(group !== undefined && { releaseGroup: group }),
        indexerId: release.indexerId,
        ...(claimed && { claimed }),
        found,
        release,
        title,
      });
    } catch (error) {
      log?.warn({ err: error }, 'a language outcome was not recorded');
    }
  }
}
