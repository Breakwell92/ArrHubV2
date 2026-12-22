import { attentionRoutes, problemTypes } from '@arrhub/contracts';
import type { CallOptions, CheckResult, ReleaseId, TitleId } from '@arrhub/contracts';
import { FailureError } from '@arrhub/importer';
import { AttentionActions, AttentionError, OrchestratorError } from '@arrhub/search';
import type { AttentionList, AttentionResponder, PickStep } from '@arrhub/search';
import { defineFeature } from '../../app/feature.js';
import type { Feature, FeatureContext } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { FailedCheckError } from '../queue/failed-check.js';
import type { FailedCheckActions } from '../queue/failed-check.js';
import { gameDetailsOf } from '../library/games/details.js';
import { answerRefusal, orchestratorOf } from '../search/orchestrator.js';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Needs attention. `list.raise` adds or refreshes an item; `actions.handle` changes what an
     * action does for one kind.
     */
    attention: { list: AttentionList; actions: AttentionActions };
  }
}

/** A grab waits this long for the VPN check, the indexer and qBittorrent. */
const actionTimeoutMs = 60_000;

/** Answers a refused action as a problem. */
const answer = (error: unknown): never => {
  if (error instanceof FailedCheckError) {
    const status = { not_found: 404, conflict: 409, unreachable: 502 }[error.kind];
    return fail(status, error.message);
  }
  if (!(error instanceof AttentionError)) return answerRefusal(error);
  switch (error.kind) {
    case 'not_found':
      return fail(404, error.message);
    case 'not_allowed':
      return fail(400, error.message, problemTypes.validationFailed);
    case 'resolved':
      return fail(409, error.message, problemTypes.alreadyResolved);
    case 'busy':
      return fail(409, error.message);
    case 'vpn':
      return fail(409, error.message, problemTypes.vpnCheckFailed);
  }
};

/** What the actions do, from the orchestrator, the database and the failure handler. */
const responderOf = (context: FeatureContext, pick?: PickStep): AttentionResponder => {
  const { database, app, log } = context;
  const orchestrator = () => orchestratorOf(context, pick);
  return {
    grab: (titleId, releaseId, options) => orchestrator().grabRelease(titleId, releaseId, options),

    searchAgain: (titleId) => {
      try {
        orchestrator().startTitle(titleId);
      } catch (error) {
        if (!(error instanceof OrchestratorError)) throw error;
        log.warn({ err: error, titleId }, 'could not search again');
      }
    },

    blocklist: (titleId, releaseId, note) => {
      const release = database.releases.get(releaseId);
      if (!release) return;
      database.transaction(() => {
        const known = database.blocklist.find({
          releaseName: release.releaseName,
          indexerId: release.indexerId,
          ...(release.infoHash !== undefined && { infoHash: release.infoHash }),
        });
        if (known) return;
        database.blocklist.add({
          releaseId,
          releaseName: release.releaseName,
          indexerId: release.indexerId,
          ...(release.infoHash !== undefined && { infoHash: release.infoHash }),
          titleId,
          reason: 'manual',
          note,
        });
        database.history.add({
          titleId,
          releaseId,
          type: 'blocklisted',
          message: `Blocklisted ${release.releaseName}: ${note}`,
        });
      });
    },

    waitForMatch: (titleId) => {
      database.titles.update(titleId, { waitForMatch: true });
    },

    failGrab: async (
      titleId: TitleId,
      releaseId: ReleaseId,
      reason: string,
      options?: CallOptions,
    ): Promise<boolean> => {
      if (!app.hasDecorator('failures')) return false;
      const [grab] = database.grabs
        .list({ titleId })
        .filter((g) => g.releaseId === releaseId && g.status !== 'failed')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (!grab) return false;
      try {
        await app.failures.failRelease(grab.id, reason, options);
        return true;
      } catch (error) {
        if (!(error instanceof FailureError)) throw error;
        if (error.kind === 'not_found') return false;
        throw new OrchestratorError('unreachable', error.message);
      }
    },

    recheckVpn: (options?: CallOptions): Promise<CheckResult> =>
      app.hasDecorator('downloadClientChecks')
        ? app.downloadClientChecks.beforeGrab(options)
        : Promise.resolve({ ok: false, message: 'No download client is set up' }),
  };
};

/**
 * Hands a failed check's "keep anyway" and "search again" to the post-download check, which resumes
 * the paused import or removes the download. The item is resolved only once that succeeds.
 */
const useFailedCheck = (actions: AttentionActions, failedCheck: FailedCheckActions): void => {
  actions.handle('failed_check', 'keep_anyway', async ({ item, signal }) => {
    const result = await failedCheck.keepAnyway(item.id, signal ? { signal } : {});
    if (result.status !== 'imported') {
      throw new FailedCheckError(
        'conflict',
        result.error ?? `The import ended as ${result.status}, so the item stays open`,
      );
    }
  });
  actions.handle('failed_check', 'search_again', ({ item, signal }) =>
    failedCheck.searchAgain(item.id, signal ? { signal } : {}),
  );
};

/** `pick` is for tests, as in the grab feature. */
export const createAttentionFeature = (pick?: PickStep): Feature =>
  defineFeature((context) => {
    const { route, app } = context;
    const { attention: list } = orchestratorOf(context, pick);
    const actions = new AttentionActions({ list, responder: responderOf(context, pick) });
    app.decorate('attention', { list, actions });
    // The post-download check's own choices, once the queue feature has added them.
    app.addHook('onReady', (done) => {
      if (app.hasDecorator('failedCheck')) useFailedCheck(actions, app.failedCheck);
      done();
    });

    // Games are named by IGDB, which the library doesn't store.
    route(attentionRoutes.list).handle(async ({ query }) => {
      await gameDetailsOf(context).warmAll();
      return list.list(query);
    });

    route(attentionRoutes.act).handle(async ({ params, body }) => {
      try {
        const item = await actions.act(params.attentionItemId, body, {
          signal: AbortSignal.timeout(actionTimeoutMs),
        });
        return list.entry(item);
      } catch (error) {
        return answer(error);
      }
    });
  });

export default createAttentionFeature();
