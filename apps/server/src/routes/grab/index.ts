import { searchRoutes } from '@arrhub/contracts';
import type { PickStep } from '@arrhub/search';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { answerRefusal, orchestratorOf } from '../search/orchestrator.js';

const grabTimeoutMs = 60_000;

/** Grabs a release chosen in an interactive search. */
export const createGrabFeature = (pick?: PickStep): Feature =>
  defineFeature((context) => {
    const orchestrator = orchestratorOf(context, pick);
    context.route(searchRoutes.grab).handle(async ({ body }) => {
      try {
        return await orchestrator.grabFromSearch(body.searchId, body.releaseId, {
          signal: AbortSignal.timeout(grabTimeoutMs),
        });
      } catch (error) {
        return answerRefusal(error);
      }
    });
  });

export default createGrabFeature();
