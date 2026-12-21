import { dirname } from 'node:path';
import { PlexConfigSchema, plexRoutes, UrlSchema } from '@arrhub/contracts';
import type { PlexConfig, PlexSection, PlexTestResult, UpdatePlex } from '@arrhub/contracts';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { readSettings } from '../settings/general.js';
import { holds, listSections, PlexError, scanFolder, sectionFor } from './client.js';
import type { Fetch, PlexConnection } from './client.js';

export const plexSettingsKey = 'plex';

const StoredSchema = z.object({ url: UrlSchema.optional(), token: z.string().min(1).optional() });
type Stored = z.infer<typeof StoredSchema>;

export interface PlexOptions {
  /** For tests: how Plex is reached. */
  fetch?: Fetch;
  /** How long imports are gathered before Plex is asked, so a season pack is one scan per folder. */
  batchMs?: number;
}

/** Plex's libraries are read again after this long, or when a scan's folder is in none of them. */
const sectionsMaxAgeMs = 10 * 60_000;

const sameOrigin = (left: string | undefined, right: string | undefined) =>
  left !== undefined && right !== undefined && new URL(left).origin === new URL(right).origin;

/**
 * A PATCH applied to what is kept. A token is only kept for the address it was given for, or one
 * given before any address.
 */
const apply = (stored: Stored, { url, token }: UpdatePlex): Stored => {
  const nextUrl = url === null ? undefined : (url ?? stored.url);
  const keptToken =
    stored.url === undefined || sameOrigin(stored.url, nextUrl) ? stored.token : undefined;
  const nextToken = token === null ? undefined : (token ?? keptToken);
  return {
    ...(nextUrl !== undefined && { url: nextUrl }),
    ...(nextToken !== undefined && { token: nextToken }),
  };
};

const publicConfig = (stored: Stored): PlexConfig =>
  PlexConfigSchema.parse({
    ...(stored.url !== undefined && { url: stored.url }),
    hasToken: stored.token !== undefined,
  });

const connectionOf = (stored: Stored): PlexConnection | undefined =>
  stored.url !== undefined && stored.token !== undefined
    ? { url: stored.url, token: stored.token }
    : undefined;

/**
 * Plex: its address and token, a test that lists its libraries, and a scan of each folder ArrHub
 * imports into, so new files show in Plex straight away. A failed scan is logged and never fails
 * an import. Plex is only told about folders, and nothing from it reaches a model.
 */
export const createPlexFeature = ({
  fetch: fetcher = fetch,
  batchMs = 10_000,
}: PlexOptions = {}): Feature =>
  defineFeature(({ route, app, database, events, log }) => {
    const read = (): Stored => database.settings.get(plexSettingsKey, StoredSchema) ?? {};

    route(plexRoutes.get).handle(() => publicConfig(read()));

    route(plexRoutes.update).handle(({ body }) => {
      const next = apply(read(), body);
      database.settings.set(plexSettingsKey, next);
      sections = undefined;
      generation += 1;
      return publicConfig(next);
    });

    route(plexRoutes.test).handle(async ({ body }): Promise<PlexTestResult> => {
      const trying = apply(read(), body);
      if (trying.url === undefined)
        return { ok: false, message: 'Give the address of Plex.', sections: [] };
      if (trying.token === undefined) {
        return { ok: false, message: 'Give a Plex token.', sections: [] };
      }
      try {
        const found = await listSections({ url: trying.url, token: trying.token }, fetcher);
        // A media folder is covered when a library holds it, or holds a folder inside it.
        const covered = (path: string) =>
          sectionFor(found, path) !== undefined ||
          found.some(({ folders }) => folders.some((folder) => holds(path, folder)));
        const unheld = readSettings(database)
          .mediaFolders.map(({ path }) => path)
          .filter((path) => !covered(path));
        const message =
          unheld.length > 0
            ? `Plex has ${String(found.length)} libraries, but none holds ${unheld.join(', ')}, so imports there are not scanned.`
            : `Plex has ${String(found.length)} libraries.`;
        return { ok: true, message, sections: found };
      } catch (error) {
        return {
          ok: false,
          message: error instanceof PlexError ? error.message : String(error),
          sections: [],
        };
      }
    });

    // Plex's libraries, read when first needed.
    let sections: { list: PlexSection[]; at: number } | undefined;
    // Counts saves, so a read that started before one isn't kept after it.
    let generation = 0;
    const sectionsNow = async (connection: PlexConnection, fresh: boolean) => {
      if (!fresh && sections && Date.now() - sections.at <= sectionsMaxAgeMs) return sections.list;
      const started = generation;
      const list = await listSections(connection, fetcher);
      if (started === generation) sections = { list, at: Date.now() };
      return list;
    };

    const waiting = new Set<string>();
    let timer: NodeJS.Timeout | undefined;
    let running: Promise<void> = Promise.resolve();

    const scanWaiting = async () => {
      const folders = [...waiting];
      waiting.clear();
      const connection = connectionOf(read());
      if (!connection) return;
      for (const folder of folders) {
        try {
          let section = sectionFor(await sectionsNow(connection, false), folder);
          // A library made since the last read.
          section ??= sectionFor(await sectionsNow(connection, true), folder);
          if (!section) {
            log.info(
              { folder },
              'No Plex library holds this folder, so Plex was not asked to scan it',
            );
            continue;
          }
          await scanFolder(connection, section.id, folder, fetcher);
          log.debug({ folder, section: section.title }, 'Asked Plex to scan a folder');
        } catch (error) {
          log.warn(
            { folder, reason: error instanceof Error ? error.message : String(error) },
            'Plex could not be asked to scan a folder',
          );
        }
      }
    };

    const stop = events.subscribe(({ event }) => {
      if (event.type !== 'import_done' || event.result.status !== 'imported') return;
      if (connectionOf(read()) === undefined) return;
      for (const file of event.result.files) waiting.add(dirname(file.destinationPath));
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        running = running.then(scanWaiting);
      }, batchMs);
      timer.unref();
    });

    app.addHook('onClose', async () => {
      stop();
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
        // Imports still gathering are scanned now rather than lost.
        running = running.then(scanWaiting);
      }
      await running;
    });
  });

export default createPlexFeature();
