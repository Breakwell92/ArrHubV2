import { defineConfig, devices } from '@playwright/test';
import { stack } from '../src/context.js';

// The phase 2 gate, on the same stack as phase 1 and at the same phone size. One test at a time,
// in order: they share one server, one anime and its reputation.
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../node_modules/.playwright-phase2',
  globalSetup: './stack.ts',
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  // A retry would find releases grabbed and blocklisted already, so it could only fail differently.
  retries: 0,
  timeout: 5 * 60_000,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Pixel 7'],
    // 360px is the narrowest phone the UI has to fit.
    viewport: { width: 360, height: 740 },
    baseURL: stack.serverUrl,
    trace: 'retain-on-failure',
  },
});
