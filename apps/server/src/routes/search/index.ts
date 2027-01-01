import { PluginError, searchRoutes } from '@arrhub/contracts';
import type { Release } from '@arrhub/contracts';
import { hashesOf } from '@arrhub/download-qbittorrent';
import { shareableMagnet } from '@arrhub/indexers';
import type { PickStep } from '@arrhub/search';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { answerRefusal, orchestratorOf } from './orchestrator.js';

const rssEveryMs = 15 * 60_000;
const wantedEveryMs = 12 * 60 * 60_000;
const magnetTimeoutMs = 30_000;

/** Interactive and automatic search, and the jobs that search on their own. */
export const createSearchFeature = (pick?: PickStep): Feature =>
  defineFeature((context) => {
    const { route, jobs, database, registry } = context;
    const orchestrator = orchestratorOf(context, pick);

    jobs.every(rssEveryMs, {
      name: 'search.rss',
      run: ({ signal }) => orchestrator.syncRecent({ signal }),
    });
    jobs.every(wantedEveryMs, {
      name: 'search.wanted',
      run: ({ signal }) => orchestrator.searchWanted({ signal }),
    });

    route(searchRoutes.start).handle(({ body }) => {
      try {
        return orchestrator.startInteractive(body);
      } catch (error) {
        return answerRefusal(error);
      }
    });

    route(searchRoutes.get).handle(
      ({ params }) =>
        orchestrator.getSearch(params.searchId) ??
        fail(404, 'No such search. It may have expired, so search again'),
    );

    /** Many sites only give the magnet link or torrent file on a page of its own. */
    const fetchMagnet = async ({ indexerId, downloadUrl, releaseName: name }: Release) => {
      const provider =
        registry.indexers.get(indexerId) ??
        fail(409, 'The indexer that found this release is no longer set up');
      try {
        const source = await provider.fetchTorrent(downloadUrl, {
          signal: AbortSignal.timeout(magnetTimeoutMs),
        });
        if (source.kind === 'magnet') return shareableMagnet({ name, magnetUri: source.magnetUri });
        const { v1, v2 } = hashesOf(source);
        return shareableMagnet({ name, infoHash: v1 ?? v2 });
      } catch (error) {
        if (error instanceof PluginError) return fail(502, error.message);
        if (error instanceof DOMException) return fail(502, 'The indexer took too long to answer');
        throw error;
      }
    };

    route(searchRoutes.magnet).handle(async ({ params }) => {
      const release = database.releases.get(params.releaseId) ?? fail(404, 'No such release');
      const { releaseName: name, downloadUrl, infoHash } = release;
      const magnetUri =
        shareableMagnet({
          name,
          magnetUri: /^magnet:/i.test(downloadUrl) ? downloadUrl : undefined,
          infoHash,
        }) ?? (await fetchMagnet(release));
      return { magnetUri: magnetUri ?? fail(502, 'The indexer gave no magnet link for it') };
    });

    route(searchRoutes.automatic).handle(({ body }) => {
      try {
        orchestrator.startAutomatic(body);
      } catch (error) {
        answerRefusal(error);
      }
    });
  });

export default createSearchFeature();
