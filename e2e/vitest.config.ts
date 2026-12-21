import { defineConfig } from 'vitest/config';

// Only the helpers' own tests. The stack runs under Playwright, with `test:stack`.
export default defineConfig({
  test: { name: '@arrhub/e2e', root: import.meta.dirname, include: ['src/**/*.test.ts'] },
});
