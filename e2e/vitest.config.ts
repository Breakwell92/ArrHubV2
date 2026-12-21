import { defineConfig } from 'vitest/config';

// Read workspace packages from source, as the root config does, so the tests need no build first.
const conditions = ['@arrhub/source', 'module', 'node', 'development|production'];

// Only the helpers' own tests. The stack runs under Playwright, with `test:stack` and `test:phase2`.
export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    name: '@arrhub/e2e',
    root: import.meta.dirname,
    include: ['src/**/*.test.ts', 'phase2/**/*.test.ts'],
  },
});
