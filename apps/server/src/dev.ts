// Starts the server for development, with no configuration needed. It is open, like a real server
// without an admin token. Set ARRHUB_ADMIN_TOKEN to try signing in.
import { resolve } from 'node:path';
import { runServer } from './app/server.js';
import { loadConfig } from './config/config.js';

const config = loadConfig(process.env, {
  dataDir: resolve(import.meta.dirname, '../.data'),
  // Only this computer, because it has no token.
  host: '127.0.0.1',
});
await runServer(config, { seed: true });
