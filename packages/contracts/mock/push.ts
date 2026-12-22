import { pushAlerts } from '@arrhub/contracts';
import type { CheckResult, PushAlert, PushChoice, RouteInput, Routes } from '@arrhub/contracts';
import { fail } from './problem.js';

type Input<Name extends keyof Routes['push']> = RouteInput<Routes['push'][Name]>;

// A real public key, as a browser refuses one that isn't a point on the curve. Nothing is sent.
const publicKey =
  'BJhCriB6xI2tj0qHD7qFBRo35P-1dZ6G4a3EwpPCR-knspKJ3zmzUgK2r6EJBTBIy5w2c-sD5fJOXaqJV-PH4dA';

/** Remembers which browsers turned notifications on, and never sends any. */
export const createMockPush = () => {
  const subscriptions = new Map<string, PushAlert[]>();
  return {
    getConfig: () => ({ publicKey }),
    save: ({ body }: Input<'save'>): PushChoice => {
      const alerts = body.alerts ?? subscriptions.get(body.endpoint) ?? [...pushAlerts];
      subscriptions.set(body.endpoint, alerts);
      return { alerts };
    },
    remove: ({ body }: Input<'remove'>): undefined => {
      subscriptions.delete(body.endpoint);
    },
    test: ({ body }: Input<'test'>): CheckResult => {
      if (!subscriptions.has(body.endpoint)) fail(404, 'Notifications are off on this device');
      return { ok: true };
    },
  };
};
