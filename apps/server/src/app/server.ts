import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { migrateDatabase, openDatabase, seedDatabase } from '@arrhub/db';
import { applyPendingRestore } from '../backup/restore.js';
import type { Config } from '../config/config.js';
import { createApp } from './app.js';
import { openFamilyEntrance } from '../auth/entrance.js';
import { logAccess } from './exposure.js';
import { openLog } from './log.js';

// Docker kills a container 10 seconds after asking it to stop, and jobs may take 5 of them.
const requestGraceMs = 3_000;

export interface ServerOptions {
  /** Fills an empty library with the development titles. */
  seed?: boolean;
}

/** Starts the whole server, and stops it when the process is told to. */
export const runServer = async (
  config: Config,
  { seed = false }: ServerOptions = {},
): Promise<void> => {
  // Holds keys and tokens, so only the user it runs as may look inside.
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const secrets = [config.adminToken ?? [], Object.values(config.secrets)].flat();
  const { log, flush, close } = await openLog(
    join(config.dataDir, 'logs'),
    config.logLevel,
    secrets,
  );
  const die = (error: unknown) => {
    log.fatal({ err: error }, 'the server failed');
    flush();
    process.exit(1);
  };
  process.on('uncaughtException', die);

  try {
    // A restore from the web UI or the CLI waits for this, as the database can't change under it.
    if (applyPendingRestore(config.dataDir)) {
      log.info('restored a backup, and kept the old database as arrhub.db.before-restore');
    }
    const database = openDatabase(join(config.dataDir, 'arrhub.db'));
    migrateDatabase(database);
    if (seed && database.titles.list().length === 0) seedDatabase(database);
    const app = await createApp({ config, database, log });

    let stopping = false;
    const stop = async (signal: string) => {
      // A terminal and a package manager can both pass on the same Ctrl+C.
      if (stopping) return;
      stopping = true;
      log.info({ signal }, 'stopping');
      const timer = setTimeout(() => {
        app.server.closeAllConnections();
      }, requestGraceMs);
      await app.close();
      clearTimeout(timer);
      database.close();
      log.info('stopped');
      await close();
      process.exit(0);
    };
    // Windows sends SIGHUP when the console window closes.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.on(signal, () => {
        stop(signal).catch(die);
      });
    }

    if (config.familyPort !== undefined) {
      const { address, port } = await openFamilyEntrance(app, {
        host: config.familyHost,
        port: config.familyPort,
      });
      log.info({ address, port }, 'the family entrance is open, and always asks for sign-in');
    }
    await app.listen({ host: config.host, port: config.port });
    // A string is a pipe or socket, which only this computer can reach.
    const listening = app
      .addresses()
      .flatMap((bound) => (typeof bound === 'string' ? [] : bound.address));
    logAccess(log, config.adminToken, listening);
  } catch (error) {
    die(error);
  }
};
