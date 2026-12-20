import { createRouter, type RouterHistory } from 'vue-router';
import { featureRoutes, publicRoutes, settingsSections } from '@/app/features';
import AppLayout from '@/layouts/AppLayout.vue';

declare module 'vue-router' {
  interface RouteMeta {
    /** Shown in the browser tab. */
    title?: string;
  }
}

/** Screens add their routes from src/features/<screen>/feature.ts, not here. */
export const createAppRouter = (history: RouterHistory) => {
  const router = createRouter({
    history,
    routes: [
      {
        path: '/',
        component: AppLayout,
        children: [
          { path: '', redirect: '/library' },
          ...featureRoutes,
          {
            path: '/settings',
            meta: { title: 'Settings' },
            component: () => import('@/features/settings/SettingsScreen.vue'),
            children: [
              // Beside the list of sections on a wide screen. A phone shows only the list.
              ...settingsSections.slice(0, 1).map(({ component }) => ({ path: '', component })),
              ...settingsSections.map(({ path, component }) => ({ path, component })),
            ],
          },
          {
            path: '/:path(.*)*',
            meta: { title: 'Not found' },
            component: () => import('./NotFoundScreen.vue'),
          },
        ],
      },
      ...publicRoutes,
    ],
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- its replacement is experimental
    scrollBehavior: (to, from, saved) => saved ?? (to.path === from.path ? false : { top: 0 }),
  });
  router.afterEach((to) => {
    document.title = to.meta.title === undefined ? 'ArrHub' : `${to.meta.title} · ArrHub`;
  });
  return router;
};
