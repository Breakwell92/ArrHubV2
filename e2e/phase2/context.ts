import type { SeededAnime } from './seed.js';

/** What the phase 2 global setup hands the tests, through the environment. */
export interface Phase2Context extends SeededAnime {
  /** The stack's temp folder. */
  dir: string;
  mediaDir: string;
}

const key = 'ARRHUB_E2E_PHASE2_CONTEXT';

export const sharePhase2 = (context: Phase2Context): void => {
  process.env[key] = JSON.stringify(context);
};

export const phase2Context = (): Phase2Context => {
  const value = process.env[key];
  if (!value) throw new Error('The stack is not set up. Run the tests with `pnpm test:phase2`.');
  return JSON.parse(value) as Phase2Context;
};
