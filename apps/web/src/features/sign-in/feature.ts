import { defineFeature } from '@/app/feature';

// main.ts opens the route named sign-in, with ?next=<path>, when the server answers 401.
export default defineFeature({
  publicRoutes: [
    {
      path: '/sign-in',
      name: 'sign-in',
      meta: { title: 'Sign in' },
      component: () => import('./SignInScreen.vue'),
    },
  ],
});
