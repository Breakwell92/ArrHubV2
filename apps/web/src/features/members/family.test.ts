import { ApiError } from '@arrhub/contracts/client';
import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { clearSession, session } from '@/stores/session';

const server = setupServer();
let mock: MockApi | undefined;
let wrapper: VueWrapper | undefined;
beforeEach(() => {
  localStorage.clear();
  clearSession();
  vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
  mock = createMockApi({ tickMs: 0 });
  server.listen({ onUnhandledFrame: 'error' });
  server.resetHandlers(...mock.handlers);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  mock?.stop();
  server.close();
  document.body.innerHTML = '';
});

const openApp = async (path: string) => {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  await flushPromises();
  return router;
};
const shows = (text: string) =>
  vi.waitFor(() => {
    expect(document.body.textContent).toContain(text);
  });
const press = async (label: string) => {
  const button = await vi.waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('button')].find(
      (each) => (each.getAttribute('aria-label') ?? each.textContent.trim()) === label,
    );
    if (!found) throw new Error(`No button says ${label}`);
    return found;
  });
  button.click();
  await flushPromises();
};
const type = async (selector: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`No ${selector}`);
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await flushPromises();
};
const submit = async (selector = 'form') => {
  document.querySelector(selector)?.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
};
const asSam = () =>
  api.session.signIn({
    body: { name: 'Sam', password: 'mock-password', device: { name: 'Phone' } },
  });

it('joins with an invite, and takes its secret out of the address', async () => {
  const router = await openApp('/join#mock-invite');
  await shows('Hello Alex');
  expect(router.currentRoute.value.fullPath).toBe('/join');
  await type('#join-password', 'four plain words');
  await submit();
  await shows("You're in, Alex");
  expect(session.value).toMatchObject({ role: 'member', member: { name: 'Alex' } });
  await press('Open ArrHub');
  await vi.waitFor(() => {
    expect(router.currentRoute.value.path).toBe('/films');
  });
});

it('opens the sign-in screen first, not an empty library, when the server knows nobody', async () => {
  vi.spyOn(api.session, 'get').mockRejectedValue(
    new ApiError({ type: 'about:blank', title: 'Sign in first', status: 401 }),
  );
  const router = await openApp('/films?sort=title');
  expect(router.currentRoute.value.fullPath).toBe('/sign-in?next=/films?sort=title');
});

it('says so when an invite no longer works', async () => {
  await openApp('/join#used-before');
  await shows("This invite doesn't work");
});

it('signs in by name, and says when the password is wrong', async () => {
  const router = await openApp('/sign-in?next=/music');
  await type('#sign-in-name', 'Sam');
  await type('#sign-in-password', 'not this one');
  await submit();
  await shows("That name and password don't match.");
  await type('#sign-in-password', 'mock-password');
  await submit();
  await vi.waitFor(() => {
    expect(router.currentRoute.value.path).toBe('/music');
  });
});

it('shows a member only what members may use', async () => {
  await asSam();
  const router = await openApp('/settings');
  const settings = wrapper?.findAll('nav[aria-label="Settings"] a').map((link) => link.text());
  expect(settings).toEqual(['Appearance', 'Account', 'Notifications']);
  await press('More');
  const text = document.body.textContent;
  for (const label of ['Films', 'Discover', 'Queue', 'Search', 'Calendar', 'Feedback'])
    expect(text).toContain(label);
  for (const label of ['Requests', 'Needs attention', 'AI chat', 'Health']) {
    expect(text).not.toContain(label);
  }
  for (const path of [
    '/settings/people',
    '/settings/indexers',
    '/settings/game-categories',
    '/queue/history',
    '/attention',
  ]) {
    await router.push('/calendar');
    await router.push(path);
    expect(router.currentRoute.value.path, path).toBe('/films');
  }
});

it('lets a member add a title in one tap, and choose nothing about folders', async () => {
  await asSam();
  const settings = vi.spyOn(api.settings, 'get');
  const add = vi.spyOn(api.library, 'add');
  const router = await openApp('/discover');
  const quick = await vi.waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>('button[aria-label^="Add "]');
    if (!found) throw new Error('nothing to add');
    return found;
  });
  quick.click();
  await vi.waitFor(() => {
    expect(add).toHaveBeenCalledOnce();
  });
  // The server's defaults, which a member can't see.
  expect(Object.keys(add.mock.calls[0]?.[0].body ?? {}).sort()).toEqual([
    'externalIds',
    'mediaType',
    'monitored',
    'searchNow',
  ]);
  const { items } = await api.library.list({ query: { mediaType: ['film'] } });
  await router.push(`/library/${items[0]?.id ?? ''}`);
  await vi.waitFor(() => {
    const settings = document.querySelector<HTMLElement>('[data-testid="title-settings"]');
    if (!settings) throw new Error('no settings yet');
    settings.click();
  });
  await vi.waitFor(() => {
    expect(document.querySelector('#title-quality')?.textContent).toContain('1080p');
  });
  expect(settings).not.toHaveBeenCalled();
});

it('signs out', async () => {
  await asSam();
  const router = await openApp('/settings/account');
  await shows('Sam');
  await press('Sign out');
  await vi.waitFor(() => {
    expect(router.currentRoute.value.name).toBe('sign-in');
  });
  expect(session.value).toBeUndefined();
});

it('adds someone, then shows a code for them and a link to send', async () => {
  await openApp('/settings/people');
  await shows("Hasn't joined yet");
  await press('Add someone');
  await type('#member-name', 'Robin');
  await submit('#member-form');
  await shows('Invite Robin');
  await vi.waitFor(() => {
    expect(document.querySelector('svg[aria-label="Invite code for Robin"]')).not.toBeNull();
  });
  await press('Send a link instead');
  await vi.waitFor(() => {
    expect(document.querySelector('[data-invite-link]')?.textContent).toMatch(
      /\/join#mock-invite-/,
    );
  });
});

it('asks before removing someone', async () => {
  await openApp('/settings/people');
  await press('Edit Sam');
  await press('Remove');
  await shows('Remove Sam?');
  await press('Remove');
  await vi.waitFor(() => {
    expect(document.querySelector('[aria-label="Edit Sam"]')).toBeNull();
  });
});
