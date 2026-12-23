# @arrhub/web

The web UI: Vue 3, Vue Router, Pinia, Tailwind CSS v4 and shadcn-vue. It is built for a phone first,
and can be installed as an app over HTTPS.

## Commands

| Command                      | What it does                                              |
| ---------------------------- | --------------------------------------------------------- |
| `pnpm --filter web dev:mock` | Run the UI against the contract's mock server. No sign-in |
| `pnpm dev`                   | Run it with the real server, sending `/api` to port 4848  |
| `pnpm --filter web test`     | Component and unit tests                                  |
| `pnpm --filter web test:e2e` | Playwright on a phone and a desktop, and the built app    |

Playwright needs a browser. On Windows, set `PLAYWRIGHT_CHANNEL=msedge` to use Edge, because
Playwright's own Chromium has hung there. Elsewhere, run
`pnpm --filter web exec playwright install --only-shell chromium` once.

## Adding a screen

Everything a screen adds lives in `src/features/<screen>/`. Its `feature.ts` is found by itself, so
no shared file changes. Replace the placeholder screen, and keep or change what is there:

```ts
export default defineFeature({
  routes: [
    {
      path: '/queue',
      name: 'queue',
      meta: { title: 'Queue' },
      component: () => import('./QueueScreen.vue'),
    },
    {
      path: '/queue/:id',
      meta: { title: 'Download' },
      component: () => import('./DownloadScreen.vue'),
    },
  ],
  nav: { label: 'Queue', icon: DownloadIcon, to: '/queue', order: 40, phone: 'bar' },
});
```

- **Page.** Wrap the screen in `ScreenPage` for the heading and margins.
- **Navigation.** `phone` is `bar` or `more`. The bar is full with five: Films, TV shows, Music,
  Discover and Queue. `useBadge` gives an entry a live count, as in `features/attention`, and More
  shows the counts of what is under it.
- **Library sections.** Films and TV shows are entries in `features/library/sections.ts`, which makes
  their routes, navigation and texts.
- **Settings.** A section is a `feature.ts` with `settings`, such as
  `features/settings/appearance/`. It opens at `/settings/<path>`.
- **Without signing in.** Use `publicRoutes` instead of `routes`.
- **Components.** Run `pnpm dlx shadcn-vue@latest add <name>` in this folder. Leave the files in
  `components/ui` as the CLI writes them.

## Data

Call the server through `api` from `@/api`. `useResource` holds one thing a store loads:

```ts
export const useQueueStore = defineStore('queue', () =>
  useResource((signal) => api.queue.list({ signal }), {
    refetchOn: ['grab', 'import_done'],
    isEmpty: ({ items }) => items.length === 0,
  }),
);
```

A component that shows it calls `store.keepFresh()` in its setup, then renders by `store.state`:
`loading`, `error`, `empty` or `ready`. While it is shown, it loads again on the events listed and on
`resync`. Late answers are dropped. Old data stays on screen if a reload fails, with the reason in
`store.error`.

When an event carries the new data, use it instead: `useServerEvent('queue_progress', (event) => ...)`
with `store.set(...)`. The app has one event stream, which the layout opens. Don't call
`api.subscribe`.

## Signing in

The device token is in `src/api/device-token.ts`. When the server answers 401, the app forgets the
token and opens the route named `sign-in`, with the address to go back to in `?next=`. After pairing,
call `setDeviceToken(token)` and go to `next`. Entering the layout again opens a new event stream.

The server is open by default, so the app needs no token and never shows the sign-in screen. If the server has `ARRHUB_ADMIN_TOKEN` set, the sign-in screen asks for that token.

## Theme

The tokens are in `src/theme/theme.css`, under shadcn's names. Use them through Tailwind, never raw
colours, so light, dark and any accent work:

| Class                                            | Use                                                                   |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| `bg-primary text-primary-foreground`             | The accent as a fill                                                  |
| `text-brand`                                     | The accent as text or an icon. `text-primary` can be too pale to read |
| `bg-primary/14 text-brand`                       | A selected item                                                       |
| `bg-card`, `bg-popover`, `bg-secondary`          | Surfaces, from low to high                                            |
| `bg-accent`                                      | Hover. This is shadcn's name, and not the accent colour               |
| `text-muted-foreground`, `text-faint-foreground` | Quieter text                                                          |
| `text-warning`, `text-destructive`               | Status                                                                |

Ubuntu is the font, as in v1. `font-inter` and `font-grotesk` are there too. On a touch screen,
buttons grow to 44px by themselves; give anything else you can tap `min-h-11`.

`public/theme-boot.js` applies the saved theme before the first paint.

## Offline and updates

`pwa/service-worker.js` stores only the app's own files. It never touches `/api`. The page itself
always comes from the server if it answers, so a reload gives the latest version. An app left open
switches at its next change of screen. `app/new-version.ts` also notices a new version when the
server comes back from a restart and when the app is opened again, and offers a refresh. It works
without the service worker, which plain http on the home network doesn't have. There is no service worker in `pnpm dev`, and mock mode uses
MSW's.
