import type { Session } from '@arrhub/contracts';
import { signedIn } from '@/api';
import { clearDeviceToken } from '@/api/device-token';
import { setSession } from '@/stores/session';

/** Starts using the app as whoever the server just signed in. Its cookie does the rest. */
export const enterAs = (session: Session) => {
  clearDeviceToken();
  signedIn();
  setSession(session);
};
