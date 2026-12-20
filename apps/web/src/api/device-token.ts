const storageKey = 'arrhub.device-token';

/**
 * The token this browser got when it was paired. The pairing screen calls `setDeviceToken`, and
 * every request after that carries it.
 */
export const getDeviceToken = (): string | undefined =>
  localStorage.getItem(storageKey) ?? undefined;

export const setDeviceToken = (token: string) => {
  localStorage.setItem(storageKey, token);
};

export const clearDeviceToken = () => {
  localStorage.removeItem(storageKey);
};
