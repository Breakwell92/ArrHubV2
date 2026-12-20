import { createClient } from '@arrhub/contracts/client';
import { clearDeviceToken, getDeviceToken } from './device-token';

let goToSignIn: () => void = () => undefined;

/** Sets what happens when the server no longer accepts this device. main.ts opens sign-in. */
export const onSignedOut = (handler: () => void) => {
  goToSignIn = handler;
};

/** The only API client in the app. Requests reject with an `ApiError` if the server refuses. */
export const api = createClient({
  token: getDeviceToken,
  fetch: async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 401) {
      const sent = new Headers(init?.headers).get('Authorization');
      const token = getDeviceToken();
      // A late answer to a request from before signing in must not sign out again.
      if (sent === (token === undefined ? null : `Bearer ${token}`)) {
        clearDeviceToken();
        goToSignIn();
      }
    }
    return response;
  },
});
