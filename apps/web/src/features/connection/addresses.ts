import type { Settings } from '@arrhub/contracts';

export type Addresses = Settings['addresses'];
export type AddressName = 'lan' | 'tailscale';

/** Home first, then Tailscale. */
const preference: AddressName[] = ['lan', 'tailscale'];

const originOf = (address: string | undefined): string | undefined => {
  if (address === undefined) return undefined;
  try {
    return new URL(address).origin;
  } catch {
    return undefined;
  }
};

/** Which saved address this page is open at, if either. */
export const whichAddress = (origin: string, addresses: Addresses): AddressName | undefined =>
  preference.find((name) => originOf(addresses[name]) === origin);

/** An https page may not call an http address: the browser blocks it as mixed content. */
export const canAsk = (pageOrigin: string, address: string): boolean =>
  !(pageOrigin.startsWith('https:') && address.startsWith('http:'));

/**
 * The origin the page should be at: the first address, home before Tailscale, that answers. It
 * asks only as far as it must, and only addresses this page may call. Undefined means stay.
 */
export const chooseOrigin = async (
  pageOrigin: string,
  addresses: Addresses,
  answers: (origin: string) => Promise<boolean>,
): Promise<string | undefined> => {
  if (whichAddress(pageOrigin, addresses) === undefined) return undefined;
  for (const name of preference) {
    const origin = originOf(addresses[name]);
    if (origin === undefined || !canAsk(pageOrigin, origin)) continue;
    if (await answers(origin)) return origin === pageOrigin ? undefined : origin;
  }
  return undefined;
};

/** Whether ArrHub answers at an origin. The server allows this from its own addresses. */
export const healthAnswers = async (
  origin: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
  timeoutMs = 4_000,
): Promise<boolean> => {
  try {
    const response = await fetch(new URL('/api/health', origin), {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { status?: unknown } | null;
    return body?.status === 'ok';
  } catch {
    return false;
  }
};
