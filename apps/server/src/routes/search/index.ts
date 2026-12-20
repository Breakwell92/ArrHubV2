import { searchRoutes } from '@arrhub/contracts';
import type { PickStep } from '@arrhub/search';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { answerRefusal, orchestratorOf } from './orchestrator.js';

const rssEveryMs = 15 * 60_000;
const wantedEveryMs = 12 * 60 * 60_000;

/** Interactive and automatic search, and the jobs that search on their own. */
export const createSearchFeature = (pick?: PickStep): Feature =>
  defineFeature((context) => {
    const { route, jobs } = context;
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

    route(searchRoutes.automatic).handle(({ body }) => {
      try {
        orchestrator.startAutomatic(body);
      } catch (error) {
        answerRefusal(error);
      }
    });
  });

export default createSearchFeature();
