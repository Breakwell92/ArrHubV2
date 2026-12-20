import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { msw } from 'msw/vite';
import { defaultClientConditions, defineConfig } from 'vite';
import { serviceWorker } from './pwa/plugin.ts';

export default defineConfig(({ mode }) => ({
  plugins: [
    vue(),
    tailwindcss(),
    // In mock mode, the msw plugin serves its service worker script. A page can have only one.
    mode === 'mock' ? msw({ mode: 'worker-only' }) : serviceWorker(),
  ],
  resolve: {
    alias: { '@': `${import.meta.dirname}/src` },
    // Read workspace packages from source, so no build is needed first.
    conditions: ['@arrhub/source', ...defaultClientConditions],
  },
  // The server from `pnpm dev`. In mock mode the browser answers these requests itself.
  ...(mode !== 'mock' && { server: { proxy: { '/api': 'http://localhost:4848' } } }),
}));
