import type { HttpHandler } from 'msw';
import { createHandlers } from './handlers.js';
import { createSeed } from './seed.js';
import { createSimulation } from './simulation.js';

export interface MockApiOptions {
  /** How often the simulation moves on. 0 leaves it to `tick`, for tests. */
  tickMs?: number;
  /** Answer 401 without a device token. Off, so a screen can be built without pairing first. */
  requireAuth?: boolean;
  /** Off, it acts as a server with no TMDB key, so Discover has only anime. On unless given. */
  tmdb?: boolean;
}

export interface MockApi {
  handlers: HttpHandler[];
  tick: () => void;
  stop: () => void;
}

/**
 * A pretend ArrHub server for MSW, in a browser (`setupWorker`) or in Node (`setupServer`). What
 * it stores is gone after a reload. Sam signs in with `mock-password`, and
 * `mock-invite` is an invite for Alex.
 */
export const createMockApi = ({
  tickMs = 1000,
  requireAuth = false,
  tmdb = true,
}: MockApiOptions = {}): MockApi => {
  const state = createSeed(new Date());
  const simulation = createSimulation(state);
  const timer = tickMs > 0 ? setInterval(simulation.tick, tickMs) : undefined;
  return {
    handlers: createHandlers(state, simulation, requireAuth, { tmdb }),
    tick: simulation.tick,
    stop: () => {
      clearInterval(timer);
    },
  };
};
