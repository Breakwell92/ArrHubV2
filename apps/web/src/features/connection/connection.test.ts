import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { ShallowRef } from 'vue';
import { api } from '@/api';
import { setSession } from '@/stores/session';

const live: { paused?: ShallowRef<boolean> } = vi.hoisted(() => ({}));
vi.mock('@/api/live-events', async () => {
  const { shallowRef: ref } = await import('vue');
  const paused = ref(false);
  live.paused = paused;
  return { livePaused: paused };
});

const { addresses, openAt, startConnection } = await import('./connection');
const paused = live.paused as ShallowRef<boolean>;

// jsdom's page is at http://localhost:3000, so that is the home address here.
const home = window.location.origin;
const tailscale = 'https://media.example.ts.net';

let stop: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
  setSession({ role: 'admin', canDownload: true });
  paused.value = false;
  window.history.replaceState(null, '', '/library?sort=title#top');
});
afterEach(() => {
  stop?.();
  stop = undefined;
});

const start = (up: string[]) => {
  const asked: string[] = [];
  const go = vi.fn<(url: string) => void>();
  stop = startConnection({
    answers: (origin) => {
      asked.push(origin);
      return Promise.resolve(up.includes(origin));
    },
    go,
  });
  return { asked, go };
};

/** Lets a check finish. Checks that start while one runs join it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const settingsWith = (saved: { lan?: string; tailscale?: string }) =>
  vi.spyOn(api.settings, 'get').mockResolvedValue({
    mediaFolders: [],
    pathMappings: [],
    defaultQualityProfiles: {},
    addresses: saved,
  });

it('learns the addresses from the server, and moves to Tailscale on the same screen when home is down', async () => {
  settingsWith({ lan: home, tailscale });
  const { asked, go } = start([tailscale]);
  await vi.waitFor(() => {
    expect(go).toHaveBeenCalledWith(`${tailscale}/library?sort=title#top`);
  });
  expect(asked).toEqual([home, tailscale]);
  expect(openAt.value).toBe('lan');
  expect(JSON.parse(localStorage.getItem('arrhub.addresses') ?? '')).toEqual({
    lan: home,
    tailscale,
  });
});

it('uses the addresses it remembered when the server does not answer', async () => {
  localStorage.setItem('arrhub.addresses', JSON.stringify({ lan: home, tailscale }));
  addresses.value = { lan: home, tailscale };
  vi.spyOn(api.settings, 'get').mockRejectedValue(new TypeError('Failed to fetch'));
  const { go } = start([tailscale]);
  await vi.waitFor(() => {
    expect(go).toHaveBeenCalledOnce();
  });
});

it('stays home while home answers, and checks again when the app comes back or live updates stop', async () => {
  settingsWith({ lan: home, tailscale });
  const { asked, go } = start([home]);
  await vi.waitFor(() => {
    expect(asked).toEqual([home]);
  });
  await settle();
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => {
    expect(asked).toHaveLength(2);
  });
  await settle();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => {
    expect(asked).toHaveLength(3);
  });
  await settle();
  paused.value = true;
  await nextTick();
  await vi.waitFor(() => {
    expect(asked).toHaveLength(4);
  });
  expect(go).not.toHaveBeenCalled();
});

it('does nothing at an address the server did not give', async () => {
  settingsWith({ lan: 'http://192.168.1.10:4848', tailscale });
  const { asked, go } = start([tailscale]);
  await vi.waitFor(() => {
    expect(addresses.value.lan).toBe('http://192.168.1.10:4848');
  });
  await Promise.resolve();
  expect(asked).toEqual([]);
  expect(go).not.toHaveBeenCalled();
  expect(openAt.value).toBeUndefined();
});
