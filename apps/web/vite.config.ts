import vue from '@vitejs/plugin-vue';
import { msw } from 'msw/vite';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  // In mock mode, the msw plugin serves its service worker script.
  plugins: [vue(), mode === 'mock' && msw({ mode: 'worker-only' })],
  // Read workspace packages from source, so no build is needed first.
  resolve: { conditions: ['@arrhub/source', ...defaultClientConditions] },
}));
