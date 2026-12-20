import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

// Components need jsdom and the Vue plugin, which the shared setup doesn't have.
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@': `${import.meta.dirname}/src` },
    conditions: ['@arrhub/source', 'module', 'browser', 'development|production'],
  },
  test: {
    name: '@arrhub/web',
    root: import.meta.dirname,
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    setupFiles: ['vitest.setup.ts'],
    restoreMocks: true,
  },
});
