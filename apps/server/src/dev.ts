// Starts the server for development, with no configuration needed. Left out of the build, so its
// well-known token can never sign in to a real server.
import { resolve } from 'node:path';
import { runServer } from './app/server.js';
import { loadConfig } from './config/config.js';

const config = loadConfig(process.env, {
  dataDir: resolve(import.meta.dirname, '../.data'),
  // Only this computer, because anyone can read the token here.
  host: '127.0.0.1',
  adminToken: 'arrhub-dev-token',
});
await runServer(config, { seed: true });
