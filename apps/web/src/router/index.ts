import type { RouteAccess } from '@arrhub/contracts';
import { createRouter, type RouterHistory } from 'vue-router';
import { featureRoutes, publicRoutes, settingsSections } from '@/app/features';
import AppLayout from '@/layouts/AppLayout.vue';
import { loadSession, may } from '@/stores/session';

declare module 'vue-router' {
  interface RouteMeta {
    /** Shown in the browser tab. */
    title?: string;
    /** Who may open it. Without this, only admins may. */
    access?: RouteAccess;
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
          { path: '', redirect: '/films' },
          ...featureRoutes,
          {
            path: '/settings',
            meta: { title: 'Settings', access: 'member' },
            component: () => import('@/features/settings/SettingsScreen.vue'),
            children: [
              // Beside the list of sections on a wide screen. A phone shows only the list.
              {
                path: '',
                component: () => import('@/features/settings/FirstSection.vue'),
              },
              ...settingsSections.map(({ path, component, access }) => ({
                path,
                component,
                // Said even when it is for admins, as a child takes its parent's otherwise.
                meta: { access },
              })),
            ],
          },
          {
            path: '/:path(.*)*',
            meta: { title: 'Not found', access: 'member' },
            component: () => import('./NotFoundScreen.vue'),
          },
        ],
      },
      ...publicRoutes,
    ],
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- its replacement is experimental
    scrollBehavior: (to, from, saved) => saved ?? (to.path === from.path ? false : { top: 0 }),
  });
  // Only to spare people screens the server would refuse them.
  router.beforeEach(async (to) => {
    if (to.matched[0]?.path !== '/') return true;
    const signedIn = await loadSession();
    if (!signedIn) return { name: 'sign-in', query: { next: to.fullPath } };
    return may(to.meta.access) || { path: '/films' };
  });
  router.afterEach((to) => {
    document.title = to.meta.title === undefined ? 'ArrHub' : `${to.meta.title} · ArrHub`;
  });
  return router;
};
