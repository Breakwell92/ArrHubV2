import { languageRoutes } from '@arrhub/contracts';
import type { AttentionItem, SearchTarget, TitleId } from '@arrhub/contracts';
import {
  DownloadedFileStage,
  LibraryScan,
  libraryFileCheck,
  throttleSpeech,
} from '@arrhub/language';
import type { Sleep, SpeechLanguageId } from '@arrhub/language';
import { OrchestratorError } from '@arrhub/search';
import { defineFeature } from '../../app/feature.js';
import type { Feature, FeatureContext } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { attentionListOf } from '../attention/list.js';
import { fileCheckTools } from '../language/file-check.js';
import type { FileCheckOptions } from '../language/file-check.js';
import { finishRecheck, recheckRequests, requestRecheck } from '../language/recheck.js';
import { readLanguageSettings } from '../language/settings.js';
import { orchestratorOf } from '../search/orchestrator.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The language check of files already in the library. The system status shows its progress. */
    libraryScan: LibraryScan;
  }
}

export const libraryScanJob = 'language.library-scan';
/** How often the scan looks for work: a re-check, a scan to carry on, or one that is due. */
export const libraryScanEveryMs = 60_000;
/** The least time between two speech samples in a scan. Checks at import don't wait. */
export const scanSpeechGapMs = 30_000;

export interface LibraryScanOptions extends FileCheckOptions {
  /** The pause between two files that are read. */
  pauseMs?: number;
  speechGapMs?: number;
  /** How often the whole library is scanned. */
  everyMs?: number;
  sleep?: Sleep;
  now?: () => Date;
  /** "Search for a replacement". By default the orchestrator's automatic search. */
  searchAgain?: (target: SearchTarget) => void;
}

const titleOf = (item: AttentionItem): TitleId =>
  item.titleId ?? fail(400, 'This item is not about a title');

/**
 * Blocklists the release a wrong file came from, when it is known, so the search for its
 * replacement doesn't grab it again.
 */
const blocklistRelease = (
  { database }: FeatureContext,
  titleId: TitleId,
  releaseId: NonNullable<AttentionItem['releaseId']>,
  note: string,
) => {
  const release = database.releases.get(releaseId);
  if (!release) return;
  database.transaction(() => {
    const identity = {
      releaseName: release.releaseName,
      indexerId: release.indexerId,
      ...(release.infoHash !== undefined && { infoHash: release.infoHash }),
    };
    if (database.blocklist.find(identity)) return;
    database.blocklist.add({ ...identity, releaseId, titleId, reason: 'bad_language', note });
    database.history.add({
      titleId,
      releaseId,
      type: 'blocklisted',
      message: `Blocklisted ${release.releaseName}: ${note}`,
    });
  });
};

/**
 * Runs stage 5 over files already in the library, title by title, and asks in Needs attention about
 * the ones in the wrong language. Re-check requests are scanned first. It reads files where they
 * are and never moves or deletes one: a replacement comes through a search and the importer.
 */
export const createLibraryScanFeature = (options: LibraryScanOptions = {}): Feature =>
  defineFeature((context) => {
    const { route, app, database, events, jobs, log, registry } = context;
    const scanLog = log.child({ part: 'library-scan' });
    const { probe, sampler, speechModel } = fileCheckTools(context, options);
    // One throttle for each model, kept while the address stays the same.
    let throttled: { model: SpeechLanguageId; slow: SpeechLanguageId } | undefined;
    const slowSpeech = (model: SpeechLanguageId) => {
      if (throttled?.model !== model) {
        throttled = {
          model,
          slow: throttleSpeech(model, {
            gapMs: options.speechGapMs ?? scanSpeechGapMs,
            ...(options.sleep && { sleep: options.sleep }),
          }),
        };
      }
      return throttled.slow;
    };
    const stage = new DownloadedFileStage({
      probe,
      speech: () => {
        const model = speechModel();
        // One sample a file in a scan, where checks at import take two.
        return model && { model: slowSpeech(model), sampler, maxSamples: 1 };
      },
      log: scanLog,
    });
    const attention = attentionListOf({ app, database, events, registry, log });
    const scan = new LibraryScan({
      store: database,
      check: libraryFileCheck(stage),
      settings: () => readLanguageSettings(database),
      rechecks: {
        next: () => recheckRequests(database)[0]?.titleId,
        finish: (titleId) => {
          finishRecheck(database, titleId);
        },
        count: () => recheckRequests(database).length,
      },
      attention: {
        raise: (item, details) => attention().raise(item, details),
        resolve: (titleId) => {
          for (const item of database.attention.listOpen(titleId)) {
            if (item.kind === 'library_mismatch') attention().resolve(item.id);
          }
        },
      },
      events,
      ...(options.pauseMs !== undefined && { pauseMs: options.pauseMs }),
      ...(options.everyMs !== undefined && { everyMs: options.everyMs }),
      ...(options.sleep && { sleep: options.sleep }),
      ...(options.now && { now: options.now }),
      log: scanLog,
    });
    app.decorate('libraryScan', scan);

    jobs.every(libraryScanEveryMs, {
      name: libraryScanJob,
      run: ({ signal }) => scan.run({ signal }),
    });

    const searchAgain =
      options.searchAgain ??
      ((target: SearchTarget) => {
        try {
          orchestratorOf(context).startAutomatic(target);
        } catch (error) {
          if (!(error instanceof OrchestratorError)) throw error;
          scanLog.warn({ err: error, ...target }, 'could not search for a replacement');
        }
      });

    // The item's answers, once the attention feature has added its actions.
    app.addHook('onReady', (done) => {
      if (app.hasDecorator('attention')) {
        const { actions } = app.attention;
        actions.handle('library_mismatch', 'keep_anyway', ({ item }) => {
          const kept = scan.keep(titleOf(item));
          scanLog.info({ titleId: item.titleId, kept: kept.map(({ id }) => id) }, 'files kept');
        });
        actions.handle('library_mismatch', 'search_again', ({ item, resolve }) => {
          const titleId = titleOf(item);
          const targets = scan.replacementTargets(titleId);
          for (const { releaseId } of scan.mismatches(titleId)) {
            if (releaseId) blocklistRelease(context, titleId, releaseId, item.message);
          }
          // Before the search, which may raise an item of its own.
          resolve();
          for (const target of targets) searchAgain(target);
        });
      }
      done();
    });

    // A title's scan is its re-check. Either way the job starts now, unless it is running, when it
    // takes the request after the title it is on.
    route(languageRoutes.scanLibrary).handle(({ body }) => {
      const { titleId } = body;
      if (titleId !== undefined) {
        if (!database.titles.get(titleId)) fail(404, 'No such title');
        requestRecheck(database, titleId);
      } else {
        scan.requestLibraryScan();
      }
      const started = jobs.runNow(libraryScanJob);
      const status = scan.status();
      // A job that was just started begins on the next tick.
      return { ...status, running: started || status.running };
    });
  });

export default createLibraryScanFeature();
