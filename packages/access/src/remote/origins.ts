import type { Settings } from '@arrhub/contracts';

type Addresses = Settings['addresses'];

/** The origins of the saved addresses, such as `https://media.example.ts.net`. */
export const addressOrigins = (addresses: Addresses): string[] =>
  [addresses.lan, addresses.tailscale].flatMap((address) => {
    if (address === undefined) return [];
    try {
      return [new URL(address).origin];
    } catch {
      return [];
    }
  });

/**
 * The request's `Origin` when it is one of the server's own addresses, so a page from one address
 * may check whether the other answers. Anything else gets no CORS header.
 */
export const allowedOrigin = (
  origin: string | undefined,
  addresses: Addresses,
): string | undefined =>
  origin !== undefined && addressOrigins(addresses).includes(origin) ? origin : undefined;
