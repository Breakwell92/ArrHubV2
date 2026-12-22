import { createClient } from '@arrhub/contracts/client';
import { clearDeviceToken, getDeviceToken } from './device-token';

let goToSignIn: () => void = () => undefined;
let signIns = 0;

/** Call after signing in, so late answers to earlier requests don't sign out again. */
export const signedIn = () => {
  signIns += 1;
};

/** Sets what happens when the server no longer accepts this device. main.ts opens sign-in. */
export const onSignedOut = (handler: () => void) => {
  goToSignIn = handler;
};

/** The only API client in the app. Requests reject with an `ApiError` if the server refuses. */
export const api = createClient({
  token: getDeviceToken,
  fetch: async (input, init) => {
    const before = signIns;
    const response = await fetch(input, init);
    if (response.status === 401 && signIns === before) {
      clearDeviceToken();
      goToSignIn();
    }
    return response;
  },
});
