import { allowedOrigin } from '@arrhub/access';
import { healthRoutes, problemTypes, systemRoutes } from '@arrhub/contracts';
import type { DiskRole, DiskSpace, TitleId } from '@arrhub/contracts';
import { CleanupAdvisor, CleanupError, markLow, removeSupersededFile } from '@arrhub/importer';
import type { ReadFile } from '@arrhub/importer';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { attentionListOf } from '../attention/list.js';
import { gameDetailsOf, withGameDetailsIn } from '../library/games/details.js';
import { readSettings } from '../settings/general.js';
import { measureDisks } from '../system/disks.js';
import { createDiskWatch } from './disks.js';
import { deleteLibraryFiles, listLibraryFiles } from './library-files.js';
import { indexerEntry, retryIndexer, watchIndexerHealth } from './indexers.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Disk space warnings, which the system status and its `disk_space` event use. */
    health: {
      /** The folders whose disks are measured, each with what it is for. */
      diskFolders(): { path: string; role: DiskRole }[];
      /** Each disk with its `low` flag, from the warning threshold in the settings. */
      markDisks<Disk extends DiskSpace>(disks: readonly Disk[]): (Disk & { low: boolean })[];
    };
  }
}

const cleanupTimeoutMs = 30_000;

export interface HealthOptions {
  /** For tests. */
  now?: () => Date;
  /** For tests: how the cleanup suggestions read a file on disk. */
  readFile?: ReadFile;
}

/**
 * The health check, indexer health, disk space warnings and cleanup suggestions. Disks are measured
 * by the system feature, whose `disk_space` event every 10 minutes raises or resolves the warning.
 */
export const createHealthFeature = ({
  now = () => new Date(),
  readFile,
}: HealthOptions = {}): Feature =>
  defineFeature((context) => {
    const { route, app, database, config, events, log } = context;
    const attention = attentionListOf(context);
    const disks = createDiskWatch(config, database, attention);

    app.decorate('health', {
      diskFolders: () => disks.folders(),
      markDisks: (measured) => markLow(measured, disks.thresholdBytes()),
    });

    const stopDisks = events.subscribe(({ event }) => {
      if (event.type === 'disk_space') disks.check(event.disks);
    });
    let stopIndexers: (() => void) | undefined;
    // The indexers and attention features load after this one.
    app.addHook('onReady', (done) => {
      if (app.hasDecorator('indexerHealth')) {
        const watch = watchIndexerHealth(database, attention, now);
        stopIndexers = app.indexerHealth.onChange((after, before) => {
          events.publish({ type: 'indexer_health', health: after });
          watch(after, before);
        });
      }
      if (app.hasDecorator('attention')) {
        app.attention.actions.handle('indexer_failing', 'search_again', retryIndexer(context));
      }
      done();
    });
    app.addHook('onClose', (_, done) => {
      stopDisks();
      stopIndexers?.();
      done();
    });

    const advisor = new CleanupAdvisor({
      // Games named from IGDB's cache, as the library doesn't store their names.
      store: withGameDetailsIn(database, gameDetailsOf(context)),
      client: () => context.registry.downloadClient,
      settings: () => {
        const { seedRatio, seedMinutes, pathMappings } = readSettings(database);
        return {
          target: {
            ...(seedRatio !== undefined && { seedRatio }),
            ...(seedMinutes !== undefined && { seedMinutes }),
          },
          pathMappings,
          // The folders the importer writes in, and so the only ones it may clean.
          mediaRoots: config.mediaRoots,
        };
      },
      ...(readFile && { readFile }),
      now,
    });

    route(systemRoutes.health).handle((_, request, reply) => {
      // A page from the server's other address may ask whether this one answers.
      const origin = allowedOrigin(request.headers.origin, readSettings(database).addresses);
      if (origin !== undefined) reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      return { status: 'ok' };
    });

    const indexerEntries = () => {
      const tracker = app.hasDecorator('indexerHealth') ? app.indexerHealth : undefined;
      const at = now();
      return database.indexers
        .list()
        .map((indexer) =>
          indexerEntry(indexer, database.indexers.getHealth(indexer.id), tracker, at),
        );
    };

    route(healthRoutes.indexers).handle(() => ({ items: indexerEntries() }));

    route(healthRoutes.summary).handle(async () => {
      const enabled = indexerEntries().filter(({ enabled: on }) => on);
      const measured = disks.describe(await measureDisks(disks.folders().map(({ path }) => path)));
      disks.check(measured);
      return {
        indexers: {
          total: enabled.length,
          healthy: enabled.filter(({ status }) => status === 'healthy').length,
          failing: enabled.filter(({ status }) => status === 'failing').length,
          backedOff: enabled.filter(({ backedOffUntil }) => backedOffUntil !== undefined).length,
        },
        disks: measured,
        diskWarningBytes: disks.thresholdBytes(),
      };
    });

    route(healthRoutes.cleanup).handle(() =>
      advisor.suggest({ signal: AbortSignal.timeout(cleanupTimeoutMs) }),
    );

    route(healthRoutes.removeFile).handle(async ({ body }) => {
      let titleId: TitleId | undefined;
      try {
        const removed = await removeSupersededFile(body.path, {
          // Asked afresh, so only a file the database knows as superseded now is removed.
          isSuperseded: async (path) => {
            const found = (await advisor.supersededFiles()).find((one) => one.path === path);
            titleId = found?.titleId;
            return found !== undefined;
          },
          mediaRoots: config.mediaRoots,
          deletePermanently: body.deletePermanently,
        });
        if (titleId) {
          const how = removed.outcome === 'recycled' ? 'Moved to the recycle folder' : 'Deleted';
          database.history.add({
            type: 'file_deleted',
            titleId,
            message: `${how}: ${removed.path}, which a later import replaced`,
          });
        }
        log.info({ path: removed.path, outcome: removed.outcome }, 'a superseded file was removed');
        return removed;
      } catch (error) {
        if (!(error instanceof CleanupError)) throw error;
        return error.kind === 'not_found'
          ? fail(404, error.message)
          : fail(400, error.message, problemTypes.validationFailed);
      }
    });

    route(healthRoutes.libraryFiles).handle(({ query }) => listLibraryFiles(context, query));
    route(healthRoutes.deleteLibraryFiles).handle(({ body }) =>
      deleteLibraryFiles(context, body.fileIds),
    );
  });

export default createHealthFeature();
