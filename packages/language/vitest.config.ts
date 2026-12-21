import { defineConfig } from 'vitest/config';

// The accuracy report's code and tests are in eval, outside src, where the shared setup doesn't look.
const conditions = ['@arrhub/source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    name: '@arrhub/language',
    root: import.meta.dirname,
    include: ['{src,eval}/**/*.test.ts'],
  },
});
