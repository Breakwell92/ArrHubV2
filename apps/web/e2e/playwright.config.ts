import { defineConfig, devices } from '@playwright/test';

const mockUrl = 'http://localhost:4310';
const builtUrl = 'http://localhost:4311';

// Use an installed browser instead of Playwright's own, such as PLAYWRIGHT_CHANNEL=msedge.
const channel = process.env['PLAYWRIGHT_CHANNEL'];

export default defineConfig({
  testDir: '.',
  outputDir: '../node_modules/.playwright',
  fullyParallel: true,
  // On Windows, Playwright's own Chromium has hung, mostly with several open. Edge has not.
  workers: 2,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  use: { ...(channel && { channel }), trace: 'on-first-retry' },
  projects: [
    {
      name: 'phone',
      testMatch: '*.spec.ts',
      testIgnore: 'offline.spec.ts',
      // 360px is the narrowest phone the UI has to fit.
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 360, height: 740 },
        baseURL: mockUrl,
      },
    },
    {
      name: 'desktop',
      testMatch: '*.spec.ts',
      testIgnore: 'offline.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        baseURL: mockUrl,
      },
    },
    {
      // The real build, as the dev server has no service worker of its own.
      name: 'built',
      testMatch: 'offline.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: builtUrl },
    },
  ],
  webServer: [
    { command: 'vite --mode mock --port 4310 --strictPort', url: mockUrl, cwd: '..' },
    {
      // Its own folder, because a test changes a file in it.
      command: [
        'vite build --outDir node_modules/.e2e --logLevel warn',
        'vite preview --outDir node_modules/.e2e --port 4311 --strictPort',
      ].join(' && '),
      url: builtUrl,
      cwd: '..',
      timeout: 120_000,
    },
  ],
});
