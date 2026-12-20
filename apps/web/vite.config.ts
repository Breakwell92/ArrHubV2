import vue from '@vitejs/plugin-vue';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  plugins: [vue()],
  // Read workspace packages from source, so no build is needed first.
  resolve: { conditions: ['@arrhub/source', ...defaultClientConditions] },
});
