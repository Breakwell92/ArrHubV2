import { createPinia } from 'pinia';
import { createApp } from 'vue';
import { createWebHistory } from 'vue-router';
import '@fontsource/ubuntu/400.css';
import '@fontsource/ubuntu/500.css';
import '@fontsource/ubuntu/700.css';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/space-grotesk/wght.css';
import './theme/theme.css';
import { onSignedOut } from './api';
import App from './app/App.vue';
import { startUpdates } from './app/updates';
import { startConnection } from './features/connection/connection';
import { refreshPush } from './features/settings/notifications/push';
import { createAppRouter } from './router';
import { clearSession } from './stores/session';
import { startTheme } from './theme/theme';

// `pnpm --filter web dev:mock`. Vite drops this from every other build.
if (import.meta.env.MODE === 'mock') {
  const { startMockApi } = await import('../mock');
  await startMockApi();
}

startTheme();

const router = createAppRouter(createWebHistory());

onSignedOut(() => {
  clearSession();
  // The first requests can fail before the first screen is known.
  void router.isReady().then(() => {
    const { name, fullPath } = router.currentRoute.value;
    // Someone with an invite isn't signed in yet.
    if (name === 'sign-in' || name === 'join') return;
    return router.push({ name: 'sign-in', query: { next: fullPath } });
  });
});

startUpdates(router);
startConnection();
// Notifications come back by themselves if the server lost this browser. Otherwise nothing changes.
refreshPush().catch(() => undefined);

createApp(App).use(createPinia()).use(router).mount('#app');
