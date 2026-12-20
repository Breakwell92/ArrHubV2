import { defineConfig } from 'vitest/config';

// The mock and its tests are outside src, where the shared setup doesn't look.
const conditions = ['@arrhub/source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    name: '@arrhub/contracts',
    root: import.meta.dirname,
    include: ['{src,mock}/**/*.test.ts'],
  },
});
