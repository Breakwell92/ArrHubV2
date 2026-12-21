import { join } from 'node:path';
import { routes } from '@arrhub/contracts';
import type { Route } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { fastify, LogController } from 'fastify';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Authenticator } from '../auth/auth.js';
import type { Config } from '../config/config.js';
import { EventBus } from '../events/event-bus.js';
import { JobScheduler } from '../jobs/jobs.js';
import { Registry } from '../registry/registry.js';
import { withSavedMediaFolders } from '../routes/settings/general.js';
import { loadFeatures } from './feature.js';
import type { Feature } from './feature.js';
import { fail, problemFrom, sendProblem } from './problem.js';
import { addRoute } from './route.js';
import { serveWeb } from './web.js';

export interface AppOptions {
  config: Config;
  database: Database;
  log: FastifyBaseLogger;
  /** By name. Left out, it is every folder in `src/routes`. */
  features?: ReadonlyMap<string, Feature>;
}

/** Logs one line for each request, once it is answered. */
class OneLinePerRequest extends LogController {
  override incomingRequest(): void {
    // The answer has its own line.
  }

  override requestCompleted(
    error: Error | null | undefined,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    const ms = Math.round(reply.elapsedTime);
    request.log.info({ req: request, res: reply, ms, ...(error && { err: error }) }, 'request');
  }
}

const answerError = (error: unknown, request: FastifyRequest, reply: FastifyReply) => {
  const problem = problemFrom(error);
  if (problem) return sendProblem(reply, problem);
  request.log.error({ err: error, req: request }, 'request failed');
  return sendProblem(reply, { type: 'about:blank', title: 'Something went wrong', status: 500 });
};

/** Builds the server, ready to listen or to be sent requests by a test. */
export const createApp = async ({
  config,
  database,
  log,
  features,
}: AppOptions): Promise<FastifyInstance> => {
  const app = fastify({
    loggerInstance: log,
    logController: new OneLinePerRequest(),
    // For a URL too broken to reach a route.
    frameworkErrors: (error, request, reply) => {
      answerError(error, request, reply);
    },
  });
  app.setErrorHandler(answerError);

  const auth = new Authenticator(config.adminToken, database.devices);
  // Without an admin token, the server is open to whoever can reach it, like an app at home or on
  // Tailscale. Setting one turns sign-in back on. `signed` routes check their links either way.
  const open = config.adminToken === undefined;
  const events = new EventBus(log);
  const jobs = new JobScheduler(database.settings, log);
  const registry = new Registry();

  app.decorateRequest('caller', undefined);
  app.addHook('onRequest', async (request) => {
    // A path without a route has nothing to protect. A route that doesn't say is closed.
    const needs = request.is404 ? 'none' : (request.routeOptions.config.auth ?? 'device');
    request.caller =
      open && needs === 'device' ? { kind: 'admin' } : await auth.check(request, needs);
  });
  // Not for a test that only sends requests, so nothing runs behind its back.
  app.addHook('onListen', () => {
    jobs.start();
  });
  app.addHook('onClose', () => jobs.stop());

  await serveWeb(app, config.webDir);

  const loaded = features ?? (await loadFeatures(join(import.meta.dirname, '../routes')));
  // Features see the saved media folders as media roots too.
  const live = withSavedMediaFolders(config, database);
  for (const [name, feature] of loaded) {
    await feature({
      route: (route) => ({
        handle: (handler) => {
          addRoute(app, route, handler);
        },
      }),
      jobs,
      events,
      registry,
      database,
      config: live,
      auth,
      log: log.child({ feature: name }),
      app,
    });
  }

  // Not a 404, which a client could take for a title or file that doesn't exist.
  const contract = Object.values(routes).flatMap((group) => Object.values<Route>(group));
  for (const { method, path, auth: needs } of contract) {
    if (app.hasRoute({ method, url: path })) continue;
    app.route({
      method,
      url: path,
      config: { auth: needs },
      handler: () => fail(501, 'This is not built yet'),
    });
  }
  return app;
};
