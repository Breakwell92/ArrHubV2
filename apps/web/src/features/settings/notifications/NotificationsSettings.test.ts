import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTestApp } from '../../../../mock/test-app';
import { api } from '@/api';
import { refreshPush } from './push';

const { open } = useTestApp();
const path = '/settings/notifications';

/** A browser with a service worker and a push service, as jsdom has neither. */
const createBrowser = (answer: NotificationPermission = 'granted') => {
  let count = 0;
  let current: PushSubscription | null = null;
  const subscribe = vi.fn(({ applicationServerKey }: { applicationServerKey: string }) => {
    count += 1;
    const key = Uint8Array.from(Buffer.from(applicationServerKey, 'base64url')).buffer;
    current = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${String(count)}`,
      options: { applicationServerKey: key, userVisibleOnly: true },
      getKey: (name: string) => new Uint8Array(name === 'auth' ? 16 : 65).fill(4).buffer,
      unsubscribe: () => {
        current = null;
        return Promise.resolve(true);
      },
    } as unknown as PushSubscription;
    return Promise.resolve(current);
  });
  const registration = {
    pushManager: { subscribe, getSubscription: () => Promise.resolve(current) },
  };
  const Notification = {
    permission: 'default' as NotificationPermission,
    requestPermission: vi.fn(() => {
      Notification.permission = answer;
      return Promise.resolve(answer);
    }),
  };
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', vi.fn());
  vi.stubGlobal('Notification', Notification);
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: () => Promise.resolve(registration),
      ready: Promise.resolve(registration),
    },
  });
  return { subscribe, Notification, current: () => current };
};

const stubs = { matchMedia: globalThis.matchMedia, scrollTo: globalThis.scrollTo };
beforeEach(() => {
  vi.stubGlobal('isSecureContext', true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // From vitest.setup.ts, for the tests that follow.
  for (const [name, stub] of Object.entries(stubs)) vi.stubGlobal(name, stub);
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

const settled = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('when they cannot be turned on', () => {
  it('asks for the https address', async () => {
    vi.stubGlobal('isSecureContext', false);
    const { wrapper } = await open(path);
    expect(wrapper.get('[data-testid="unsupported"]').text()).toContain('https address');
    expect(wrapper.find('[data-action="turn-on"]').exists()).toBe(false);
  });

  it('sends an iPhone to the home screen first', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS)');
    const { wrapper } = await open(path);
    expect(wrapper.get('[data-testid="unsupported"]').text()).toContain('Add to Home Screen');
  });

  it('says so when the user blocked them', async () => {
    const { subscribe } = createBrowser('denied');
    const { wrapper } = await open(path);
    await settled();
    await wrapper.get('[data-action="turn-on"]').trigger('click');
    await settled();
    expect(wrapper.get('[role="alert"]').text()).toContain('blocked');
    expect(subscribe).not.toHaveBeenCalled();
  });
});

it('is off until turned on, then has a switch for each alert, a test and an off button', async () => {
  const browser = createBrowser();
  const { wrapper } = await open(path);
  await settled();
  expect(browser.Notification.requestPermission).not.toHaveBeenCalled();
  expect(wrapper.find('[role="switch"]').exists()).toBe(false);

  await wrapper.get('[data-action="turn-on"]').trigger('click');
  await settled();
  const states = () =>
    wrapper.findAll('[role="switch"]').map((one) => one.attributes('aria-checked'));
  expect(states()).toEqual(['true', 'true', 'true']);

  await wrapper.get('#alert-download_finished').trigger('click');
  await settled();
  expect(states()).toEqual(['false', 'true', 'true']);
  expect(await refreshPush()).toEqual(['request', 'needs_attention']);

  await wrapper.get('[data-action="test"]').trigger('click');
  await settled();
  expect(wrapper.get('[data-testid="check-result"]').text()).toContain('Sent');

  await wrapper.get('[data-action="turn-off"]').trigger('click');
  await settled();
  expect(browser.current()).toBeNull();
  expect(wrapper.find('[data-action="turn-on"]').exists()).toBe(true);
});

it('puts a switch back when the server does not take it', async () => {
  createBrowser();
  const { wrapper } = await open(path);
  await settled();
  await wrapper.get('[data-action="turn-on"]').trigger('click');
  await settled();
  vi.spyOn(api.push, 'save').mockRejectedValue(new Error('offline'));
  await wrapper.get('#alert-needs_attention').trigger('click');
  await settled();
  expect(wrapper.get('#alert-needs_attention').attributes('aria-checked')).toBe('true');
  expect(wrapper.get('[role="alert"]').text()).toContain("didn't answer");
});

describe('refreshPush', () => {
  it('does nothing while notifications are off', async () => {
    createBrowser();
    const getConfig = vi.spyOn(api.push, 'getConfig');
    expect(await refreshPush()).toBeUndefined();
    expect(getConfig).not.toHaveBeenCalled();
  });

  it('subscribes again when the server has a new key', async () => {
    const browser = createBrowser();
    const { wrapper } = await open(path);
    await settled();
    await wrapper.get('[data-action="turn-on"]').trigger('click');
    await settled();
    const before = browser.current()?.endpoint;
    const publicKey = Buffer.alloc(65, 9).toString('base64url');
    vi.spyOn(api.push, 'getConfig').mockResolvedValue({ publicKey });
    await refreshPush();
    expect(browser.current()?.endpoint).not.toBe(before);
    expect(browser.subscribe).toHaveBeenLastCalledWith({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
  });
});
