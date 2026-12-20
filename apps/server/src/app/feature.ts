import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Route } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Authenticator } from '../auth/auth.js';
import type { Config } from '../config/config.js';
import type { EventBus } from '../events/event-bus.js';
import type { JobScheduler } from '../jobs/jobs.js';
import type { Registry } from '../registry/registry.js';
import type { RouteHandler } from './route.js';

/** What the server gives each feature. */
export interface FeatureContext {
  /**
   * Implements a route of the contract. The handler comes in a second call, because TypeScript
   * only checks it well once it knows the route.
   */
  route: <const R extends Route>(route: R) => { handle: (handler: RouteHandler<R>) => void };
  jobs: JobScheduler;
  events: EventBus;
  registry: Registry;
  database: Database;
  config: Config;
  auth: Authenticator;
  log: FastifyBaseLogger;
  /**
   * For hooks such as `onClose`, and the rare route outside the contract. Such a route needs a
   * device token unless its `config.auth` says otherwise.
   */
  app: FastifyInstance;
}

/** Adds a feature to the server. Runs once, before the server listens. */
export type Feature = (context: FeatureContext) => void | Promise<void>;

/** Gives a feature its types. Every `src/routes/<feature>/index.ts` exports one as its default. */
export const defineFeature = (feature: Feature): Feature => feature;

/** Loads every folder in `folder`, in name order, so adding a feature changes no shared file. */
export const loadFeatures = async (folder: string): Promise<Map<string, Feature>> => {
  // .ts when run from source, and .js once built.
  const index = `index${extname(import.meta.filename)}`;
  const entries = await readdir(folder, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isDirectory()).map(({ name }) => name);
  const features = new Map<string, Feature>();
  for (const name of names.sort()) {
    const path = join(folder, name, index);
    // Otherwise a misspelt file name would leave the feature out without a word.
    if (!existsSync(path)) throw new Error(`The feature folder ${name} has no ${index}`);
    const module = (await import(pathToFileURL(path).href)) as { default?: unknown };
    if (typeof module.default !== 'function') {
      throw new Error(`The feature ${name} has no default export made with defineFeature`);
    }
    features.set(name, module.default as Feature);
  }
  return features;
};
