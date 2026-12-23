import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import type { EffectScope } from 'vue';

const live: { resync?: () => void } = vi.hoisted(() => ({}));
vi.mock('@/api/live-events', () => ({
  useServerEvent: (_: string, handler: () => void) => {
    live.resync = handler;
  },
}));
const { filesOf, useNewVersion } = await import('./new-version');

const page = (script: string) =>
  `<!doctype html><link rel="stylesheet" href="/assets/index-1.css"><script type="module" src="/assets/index-${script}.js"></script>`;

let scope: EffectScope;
const ask = vi.fn<typeof fetch>();
beforeEach(() => {
  scope = effectScope();
  vi.stubGlobal('fetch', ask);
});
afterEach(() => {
  scope.stop();
  ask.mockReset();
  vi.unstubAllGlobals();
});

const start = () => {
  const version = scope.run(() => useNewVersion(filesOf(page('a'))));
  if (!version) throw new Error('the scope has ended');
  return version;
};
const serve = (html: string, status = 200) => {
  ask.mockImplementation(() => Promise.resolve(new Response(html, { status })));
};
/** The server came back from a restart. */
const comeBack = async () => {
  live.resync?.();
  await flushPromises();
};

it('offers a refresh once the server has another version of the app', async () => {
  const { offered } = start();
  serve(page('a'));
  await comeBack();
  expect(offered.value).toBe(false);
  serve(page('b'));
  await comeBack();
  expect(offered.value).toBe(true);
  // The old version was put back.
  serve(page('a'));
  await comeBack();
  expect(offered.value).toBe(false);
});

it('looks when the app is opened again', async () => {
  const { offered } = start();
  serve(page('b'));
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await flushPromises();
  expect(offered.value).toBe(true);
});

it('stays away after "Not now", until there is yet another version', async () => {
  const { offered, dismiss } = start();
  serve(page('b'));
  await comeBack();
  dismiss();
  await comeBack();
  expect(offered.value).toBe(false);
  serve(page('c'));
  await comeBack();
  expect(offered.value).toBe(true);
});

it('says nothing when the answer is no page of the app', async () => {
  const { offered } = start();
  serve('Bad gateway', 502);
  await comeBack();
  serve('<h1>Sign in to the hotel Wi-Fi</h1>');
  await comeBack();
  ask.mockRejectedValue(new TypeError('Failed to fetch'));
  await comeBack();
  expect(offered.value).toBe(false);
});

it('asks again when the server restarts while it is asking', async () => {
  const { offered } = start();
  let answer: (response: Response) => void = () => undefined;
  ask.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await comeBack();
  ask.mockImplementation(() => Promise.resolve(new Response(page('b'))));
  await comeBack();
  expect(ask).toHaveBeenCalledOnce();
  answer(new Response(page('a')));
  await flushPromises();
  expect(offered.value).toBe(true);
});
