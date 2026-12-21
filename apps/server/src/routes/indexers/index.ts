import { randomUUID } from 'node:crypto';
import {
  IndexerIdSchema,
  IndexerSchema,
  indexerRoutes,
  mergePatch,
  PluginError,
  problemTypes,
} from '@arrhub/contracts';
import type {
  CheckResult,
  Indexer,
  IndexerEntry,
  IndexerHealth,
  IndexerId,
  IndexerProvider,
  Problem,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import {
  asPluginError,
  builtInDefinitions,
  defaultBackoff,
  HealthTracker,
  IndexerManager,
  untilAborted,
  type HealthStore,
} from '@arrhub/indexers';
import { defineFeature } from '../../app/feature.js';
import { fail, ProblemError } from '../../app/problem.js';
import { readSettings } from '../settings/general.js';
import { addDefaultIndexers } from './defaults.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Each indexer's health as searches and tests go, with its recent success rate. */
    indexerHealth: HealthTracker;
  }
}

type Issues = NonNullable<Problem['errors']>;

const testTimeoutMs = 60_000;

const invalid = (errors: Issues): never => {
  throw new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors,
  });
};

/** Sorts by a field, with a leading `-` for descending, and cuts out one page. */
const pageOf = <T>(
  items: readonly T[],
  { page, pageSize, sort }: { page: number; pageSize: number; sort: string },
  valueOf: (item: T, field: string) => string | number,
) => {
  const direction = sort.startsWith('-') ? -1 : 1;
  const field = sort.replace(/^-/, '');
  const sorted = [...items].sort((left, right) => {
    const a = valueOf(left, field);
    const b = valueOf(right, field);
    return a === b ? 0 : (a < b ? -1 : 1) * direction;
  });
  return { items: sorted.slice((page - 1) * pageSize, page * pageSize), total: items.length };
};

const sameHost = (left: string, right: string) => new URL(left).origin === new URL(right).origin;

/** Health from searches, kept only while the indexer exists. */
const healthStore = (database: Database): HealthStore => ({
  getHealth: (id) => database.indexers.getHealth(id),
  saveHealth: (health) => {
    if (database.indexers.get(health.indexerId)) database.indexers.saveHealth(health);
  },
});

export default defineFeature(async ({ route, app, config, database, registry, log }) => {
  const definitions = await builtInDefinitions();
  if (config.defaultIndexers) addDefaultIndexers(database, definitions);
  const tracker = new HealthTracker(healthStore(database));
  app.decorate('indexerHealth', tracker);
  const manager = new IndexerManager({
    definitions,
    health: tracker,
    // An indexer that keeps failing is skipped for a while (DEV-379).
    backoff: defaultBackoff,
    // Read at search time, so a saved address applies without a restart.
    flareSolverrUrl: () => readSettings(database).flareSolverrUrl,
  });

  /** Brings the manager and the registry in line with the database. */
  const registered = new Set<IndexerId>();
  const refresh = () => {
    const stored = database.indexers
      .list()
      .map((indexer) => ({ indexer, apiKey: database.indexers.getApiKey(indexer.id) }));
    for (const { indexerId, error } of manager.sync(stored)) {
      log.warn({ indexerId, err: error }, 'an indexer could not be set up, so it is left out');
    }
    for (const id of registered) registry.indexers.remove(id);
    registered.clear();
    for (const provider of manager.providers()) {
      registry.indexers.register(provider);
      registered.add(provider.indexerId);
    }
  };
  refresh();

  const entryOf = (indexer: Indexer): IndexerEntry => {
    const health: Partial<IndexerHealth> = database.indexers.getHealth(indexer.id);
    delete health.indexerId;
    return { ...indexer, health: health as IndexerEntry['health'] };
  };

  /** Checks what the schema can't, and builds a provider that keeps no health. 400 if it can't. */
  const checked = (indexer: Indexer, apiKey: string | undefined): IndexerProvider => {
    const errors: Issues = [];
    const address = new URL(indexer.baseUrl);
    if (address.username || address.password || address.search || address.hash) {
      const message = 'the address must not hold a login, query or fragment: put a key in apiKey';
      errors.push({ path: 'body.baseUrl', message });
    }
    if (indexer.kind === 'definition') {
      if (indexer.definitionId === undefined) {
        errors.push({ path: 'body.definitionId', message: 'a definition indexer needs one' });
      } else if (!definitions.has(indexer.definitionId)) {
        errors.push({ path: 'body.definitionId', message: 'there is no such bundled definition' });
      }
      if (apiKey !== undefined) {
        errors.push({ path: 'body.apiKey', message: 'bundled definitions take no API key' });
      }
    } else if (indexer.definitionId !== undefined) {
      errors.push({ path: 'body.definitionId', message: 'only definition indexers have one' });
    }
    if (errors.length > 0) invalid(errors);
    try {
      return manager.build({ ...indexer, apiKey });
    } catch (error) {
      return invalid([{ path: 'body.baseUrl', message: asPluginError(error).message }]);
    }
  };

  /** A whole indexer from a PATCH body, and the key to use with it. */
  const patched = (
    current: Indexer,
    { apiKey, ...changes }: { apiKey?: string | null | undefined } & object,
  ) => {
    const result = IndexerSchema.safeParse(mergePatch(current, changes));
    if (!result.success) {
      invalid(
        result.error.issues.map(({ path, message }) => ({
          path: ['body', ...path].join('.'),
          message,
        })),
      );
    }
    const next = result.data as Indexer;
    // So a changed address can't carry the stored key to another host.
    if (apiKey === undefined && current.hasApiKey && !sameHost(current.baseUrl, next.baseUrl)) {
      invalid([{ path: 'body.apiKey', message: 'give the API key again for a new host' }]);
    }
    const key = apiKey === undefined ? database.indexers.getApiKey(current.id) : apiKey;
    return { next, apiKey, provider: checked(next, key ?? undefined) };
  };

  const check = async (provider: IndexerProvider): Promise<CheckResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new PluginError('unreachable', 'no answer within 60s'));
    }, testTimeoutMs);
    try {
      await untilAborted(provider.test({ signal: controller.signal }), controller.signal);
      return { ok: true, message: 'The indexer answered' };
    } catch (error) {
      if (!(error instanceof PluginError)) {
        log.warn({ indexerId: provider.indexerId, err: error }, 'an indexer test failed');
      }
      return { ok: false, message: asPluginError(error).message };
    } finally {
      clearTimeout(timer);
    }
  };

  const found = (id: IndexerId) => database.indexers.get(id) ?? fail(404, 'No such indexer');

  route(indexerRoutes.list).handle(({ query }) =>
    pageOf(database.indexers.list().map(entryOf), query, (entry, field) =>
      field === 'name' ? entry.name.toLowerCase() : entry.priority,
    ),
  );

  route(indexerRoutes.definitions).handle(({ query }) => {
    const items = [...definitions.values()].flatMap(({ id, name, links }) =>
      links[0] ? [{ id, name, baseUrl: links[0] }] : [],
    );
    return pageOf(items, query, (item) => item.name.toLowerCase());
  });

  route(indexerRoutes.create).handle(({ body }) => {
    const { apiKey, ...fields } = body;
    const now = new Date().toISOString();
    // The id and dates are only there to check the rest. The repository sets its own.
    const whole = { ...fields, id: IndexerIdSchema.parse(randomUUID()), hasApiKey: false };
    checked({ ...whole, createdAt: now, updatedAt: now }, apiKey);
    const indexer = database.indexers.create({
      ...fields,
      ...(apiKey !== undefined && { apiKey }),
    });
    refresh();
    return entryOf(indexer);
  });

  route(indexerRoutes.update).handle(({ params, body }) => {
    const current = found(params.indexerId);
    const { next, apiKey } = patched(current, body);
    const indexer =
      database.indexers.update(current.id, {
        name: next.name,
        baseUrl: next.baseUrl,
        enabled: next.enabled,
        priority: next.priority,
        minSeeders: next.minSeeders,
        useFlareSolverr: next.useFlareSolverr,
        ...(apiKey !== undefined && { apiKey }),
      }) ?? fail(404, 'No such indexer');
    refresh();
    return entryOf(indexer);
  });

  route(indexerRoutes.remove).handle(({ params }) => {
    if (!database.indexers.delete(params.indexerId)) fail(404, 'No such indexer');
    tracker.forget(params.indexerId);
    refresh();
  });

  route(indexerRoutes.testNew).handle(({ body }) => {
    const { apiKey, ...fields } = body;
    const now = new Date().toISOString();
    const id = IndexerIdSchema.parse(randomUUID());
    const whole = { ...fields, id, hasApiKey: false, createdAt: now, updatedAt: now };
    return check(checked(whole, apiKey));
  });

  route(indexerRoutes.test).handle(({ params, body }) => {
    const current = found(params.indexerId);
    const unchanged = Object.keys(body).length === 0;
    // The running provider keeps its rate limit and records the result in its health.
    const running = unchanged ? manager.get(current.id) : undefined;
    return check(running ?? patched(current, body).provider);
  });
});
