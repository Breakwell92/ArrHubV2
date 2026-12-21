import { LanguageSignalSchema, PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  LanguageCode,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
  MediaInfo,
} from '@arrhub/contracts';
import { sampleSeconds, sampleStart } from './sample.js';
import type { AudioSampler } from './sample.js';
import type { SpeechLanguageId } from './speech.js';
import { readTracks } from './tracks.js';
import type { ProbedFile } from './tracks.js';

/** Reads a file's tracks, such as `probeFile` from `@arrhub/media-files`. */
export type FileProbe = (path: string, options?: CallOptions) => Promise<MediaInfo>;

/** The optional speech check. Off unless both parts are given. */
export interface SpeechCheck {
  model: SpeechLanguageId;
  sampler: AudioSampler;
  /** How many untagged tracks may be sampled for one release. 2 by default. */
  maxSamples?: number;
}

export interface DownloadedFileStageOptions {
  probe: FileProbe;
  /** Read on every check, so a changed setting applies at once. Undefined is off. */
  speech?: () => SpeechCheck | undefined;
  now?: () => Date;
  log?: { warn(details: object, message: string): void };
}

const maxEvidenceLength = 500;

const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'something went wrong';

/**
 * Stage 5: checks the downloaded files themselves. ffprobe reads the language tags of the audio and
 * subtitle streams. Where audio is untagged or `und`, an optional speech model listens to a
 * 30-second sample. The pipeline runs it once the files are there, whatever the earlier stages said,
 * and its signal then decides the verdict.
 *
 * It says nothing when no audio language can be found. It throws `PluginError` when no file can be
 * read, such as when ffprobe is missing, so the verdict isn't cached without it. A speech model that
 * can't be reached only lowers the confidence: the check goes on with the tags it has.
 */
export class DownloadedFileStage implements LanguageStagePlugin {
  readonly id = 'downloaded_file_check' as const;
  readonly costTier = 4;
  readonly #probe: FileProbe;
  readonly #speech: () => SpeechCheck | undefined;
  readonly #now: () => Date;
  readonly #log: DownloadedFileStageOptions['log'];

  constructor(options: DownloadedFileStageOptions) {
    this.#probe = options.probe;
    this.#speech = options.speech ?? (() => undefined);
    this.#now = options.now ?? (() => new Date());
    this.#log = options.log;
  }

  async evaluate(
    _release: LanguageStageRelease,
    context: LanguageStageContext,
    options?: CallOptions,
  ): Promise<LanguageStageResult | undefined> {
    const paths = context.downloadedFiles ?? [];
    if (paths.length === 0) return undefined;

    const probed: ProbedFile[] = [];
    let failure: unknown;
    for (const path of paths) {
      options?.signal?.throwIfAborted();
      try {
        probed.push({ path, info: await this.#probe(path, options) });
      } catch (error) {
        options?.signal?.throwIfAborted();
        failure = error;
      }
    }
    if (probed.length === 0) {
      throw new PluginError(
        'unreachable',
        `The downloaded files can't be read: ${messageOf(failure)}`,
        {
          cause: failure,
        },
      );
    }

    const speechReasons: string[] = [];
    // Any language will do, so there is nothing worth sending a sample for.
    const identified =
      context.preference === 'any'
        ? new Map<number, LanguageCode>()
        : await this.#listen(probed, speechReasons, options);
    const reading = readTracks(probed, {
      identified,
      unreadable: paths.length - probed.length,
    });
    if (!reading) return undefined;
    const evidence = reading.evidence.join('\n').slice(0, maxEvidenceLength);
    const signal = LanguageSignalSchema.parse({
      stage: this.id,
      audioLanguages: reading.audio,
      subtitleLanguages: reading.subtitles,
      confidence: reading.confidence,
      reasons: [...reading.reasons, ...speechReasons],
      ...(evidence && { evidence }),
      checkedAt: this.#now().toISOString(),
    });
    return { signal };
  }

  /**
   * Samples the untagged audio of the first file that has some, and returns what the model heard by
   * the track's position among the file's audio tracks.
   */
  async #listen(
    probed: readonly ProbedFile[],
    reasons: string[],
    options: CallOptions | undefined,
  ): Promise<Map<number, LanguageCode>> {
    const heard = new Map<number, LanguageCode>();
    const file = probed.find(({ info }) => info.audio.some((track) => !track.language));
    if (!file) return heard;
    const speech = this.#speech();
    if (!speech) return heard;
    const untagged = file.info.audio
      .map((track, position) => ({ track, position }))
      .filter(({ track }) => !track.language)
      .slice(0, speech.maxSamples ?? 2);
    for (const { track, position } of untagged) {
      options?.signal?.throwIfAborted();
      try {
        const sample = await speech.sampler(
          {
            path: file.path,
            streamIndex: track.index,
            startSeconds: sampleStart(file.info.durationSeconds),
            seconds: sampleSeconds,
          },
          options,
        );
        const language = await speech.model.identify(sample, options);
        if (language) heard.set(position, language);
        else
          reasons.push(
            `the speech model named no language for audio track ${String(position + 1)}`,
          );
      } catch (error) {
        options?.signal?.throwIfAborted();
        this.#log?.warn({ err: error }, 'the speech language check failed');
        reasons.push(`the speech check failed: ${messageOf(error)}`);
        // The model or ffmpeg is down, so the other tracks would fail the same way.
        break;
      }
    }
    return heard;
  }
}
