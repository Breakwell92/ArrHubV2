import { createApp } from 'vue';
import App from './App.vue';

// `pnpm --filter web dev:mock`. Vite drops this from every other build.
if (import.meta.env.MODE === 'mock') {
  const { startMockApi } = await import('../mock');
  await startMockApi();
}

createApp(App).mount('#app');
