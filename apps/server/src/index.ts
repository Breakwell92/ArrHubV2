import { runServer } from './app/server.js';
import { ConfigError, loadConfig } from './config/config.js';

try {
  await runServer(loadConfig(process.env));
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
