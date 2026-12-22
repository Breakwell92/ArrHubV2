import type { PostImportHook } from '@arrhub/importer';
import { DownloadedFileStage, LanguagePipeline, PostDownloadCheck } from '@arrhub/language';
import type { FeatureContext } from '../../app/feature.js';
import { attentionListOf } from '../attention/list.js';
import { fileCheckTools } from '../language/file-check.js';
import type { FileCheckOptions } from '../language/file-check.js';
import { reputationOf } from '../language/reputation.js';
import { readLanguageSettings } from '../language/settings.js';

/** For tests: a fake ffprobe, ffmpeg and speech model in place of the real ones. */
export type LanguageCheckOptions = FileCheckOptions;

/**
 * Stage 5 of the language engine as the importer's post-import hook. It reads files with the tools
 * `fileCheckTools` sets up, which the library scan shares.
 */
export const createLanguageCheck = (
  context: FeatureContext,
  options: LanguageCheckOptions = {},
): PostImportHook => {
  const { database, events, log, app, registry } = context;
  const checkLog = log.child({ part: 'language-check' });
  const { probe, sampler, speechModel } = fileCheckTools(context, options);
  const settings = () => readLanguageSettings(database);
  const reputation = reputationOf(database);
  const attention = attentionListOf({ app, database, events, registry, log });
  const pipeline = new LanguagePipeline({
    stages: [
      new DownloadedFileStage({
        probe,
        speech: () => {
          const model = speechModel();
          return model && { model, sampler };
        },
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
