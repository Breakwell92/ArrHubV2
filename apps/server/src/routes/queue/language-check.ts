import type { PostImportHook } from '@arrhub/importer';
import {
  DownloadedFileStage,
  ffmpegSampler,
  HttpSpeechLanguageId,
  LanguagePipeline,
  PostDownloadCheck,
} from '@arrhub/language';
import type { AudioSampler, FileProbe, SpeechLanguageId } from '@arrhub/language';
import { probeFile } from '@arrhub/media-files';
import type { FeatureContext } from '../../app/feature.js';
import { attentionListOf } from '../attention/list.js';
import { reputationOf } from '../language/reputation.js';
import { readLanguageSettings } from '../language/settings.js';

/** For tests: a fake ffprobe, ffmpeg and speech model in place of the real ones. */
export interface LanguageCheckOptions {
  probe?: FileProbe;
  sampler?: AudioSampler;
  speech?: SpeechLanguageId;
}

/**
 * Stage 5 of the language engine as the importer's post-import hook. ffprobe is ARRHUB_FFPROBE or
 * the one on the PATH, and ffmpeg ARRHUB_FFMPEG. The speech check is on only when `speechUrl` is
 * configured.
 */
export const createLanguageCheck = (
  { database, events, config, log, app }: FeatureContext,
  options: LanguageCheckOptions = {},
): PostImportHook => {
  const checkLog = log.child({ part: 'language-check' });
  const probeCommand = process.env.ARRHUB_FFPROBE ?? 'ffprobe';
  const probe: FileProbe = options.probe ?? ((path) => probeFile(path, { command: probeCommand }));
  const sampler =
    options.sampler ?? ffmpegSampler({ command: process.env.ARRHUB_FFMPEG ?? 'ffmpeg' });
  const apiKey = config.secrets.speech;
  const model =
    options.speech ??
    (config.speechUrl === undefined
      ? undefined
      : new HttpSpeechLanguageId({
          url: config.speechUrl,
          ...(config.speechModel !== undefined && { model: config.speechModel }),
          ...(apiKey !== undefined && { apiKey }),
        }));
  const settings = () => readLanguageSettings(database);
  const reputation = reputationOf(database);
  const attention = attentionListOf({ app, database, events });
  const pipeline = new LanguagePipeline({
    stages: [
      new DownloadedFileStage({
        probe,
        speech: () => model && { model, sampler },
        log: checkLog,
      }),
    ],
    store: database.releases,
    threshold: () => settings().confidenceThreshold,
  });
  const check = new PostDownloadCheck({
    judge: (release, context, callOptions) => pipeline.judge(release, context, callOptions),
    settings,
    store: database,
    // Through the attention list, which keeps one item for each release and announces it.
    attention: { raise: (item, details) => attention().raise(item, details) },
    events,
    // Keeps the torrent and its files until the person chooses. The blocklist feature loads
    // first, but read it per call all the same.
    blocklistAndSearch: (grabId, reason, callOptions) =>
      app.hasDecorator('failures')
        ? app.failures.failRelease(grabId, reason, { ...callOptions, keepTorrent: true })
        : Promise.reject(new Error('Failed downloads are not handled on this server')),
    // Counts the claim for the release group and the indexer. The history keeps each wrong claim.
    recordOutcome: (outcome) => {
      const { correct, releaseGroup, indexerId, releaseId } = outcome;
      const counted = reputation.record(outcome);
      checkLog.info(
        { correct, releaseGroup, indexerId, releaseId, claims: counted.map(({ claim }) => claim) },
        correct ? 'a language claim was right' : 'a language claim was wrong',
      );
    },
    log: checkLog,
  });
  return (input, callOptions) => check.run(input, callOptions);
};
