import { defineConfig, devices } from '@playwright/test';
import { stack } from './src/context.js';

// The whole stack, at phone size. One test at a time, since they share one server and queue.
export default defineConfig({
  testDir: 'tests',
  outputDir: 'node_modules/.playwright',
  globalSetup: './src/stack.ts',
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  // A retry would find the release grabbed already, so it could only fail differently.
  retries: 0,
  timeout: 4 * 60_000,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Pixel 7'],
    // 360px is the narrowest phone the UI has to fit.
    viewport: { width: 360, height: 740 },
    baseURL: stack.serverUrl,
    trace: 'retain-on-failure',
  },
});
