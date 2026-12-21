import type { SeededTitle } from './seed.js';

// These match compose.yaml.
export const stack = {
  serverUrl: `http://127.0.0.1:${process.env.ARRHUB_E2E_PORT ?? '4850'}`,
  downloader: 'http://127.0.0.1:8080',
  seeder: 'http://127.0.0.1:8081',
  login: { username: 'admin', password: 'arrhub-test' },
  /** The host, as the containers see it on their network. */
  gateway: '172.31.98.1',
  seederPeer: { ip: '172.31.98.3', port: 6881 },
  trackerPort: 6969,
};

/** The media folder of each type, inside the media root. */
export const mediaFolders = { film: 'films', series: 'series', anime: 'anime' } as const;

/** What the global setup hands the tests, through the environment. */
export interface StackContext {
  /** The stack's temp folder. */
  dir: string;
  mediaDir: string;
  titles: SeededTitle[];
}

const key = 'ARRHUB_E2E_CONTEXT';

export const shareContext = (context: StackContext): void => {
  process.env[key] = JSON.stringify(context);
};

export const stackContext = (): StackContext => {
  const value = process.env[key];
  if (!value) throw new Error('The stack is not set up. Run the tests with `pnpm test:stack`.');
  return JSON.parse(value) as StackContext;
};
