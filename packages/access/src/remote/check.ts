import type { CheckResult } from '@arrhub/contracts';

export interface AddressCheckOptions {
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  /** How long a result is kept. */
  cacheMs?: number;
  now?: () => number;
}

const ask = async (
  address: string,
  fetch: typeof globalThis.fetch,
  timeoutMs: number,
): Promise<CheckResult> => {
  let url: URL;
  try {
    url = new URL('/api/health', address);
  } catch {
    return { ok: false, message: `${address} is not an address` };
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok)
      return { ok: false, message: `${url.origin} answered ${String(response.status)}` };
    const body: unknown = await response.json();
    if ((body as { status?: unknown } | null)?.status !== 'ok') {
      return { ok: false, message: `${url.origin} is not ArrHub` };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: `${url.origin} didn't answer` };
  }
};

/**
 * Whether ArrHub answers at an address, by asking its `/api/health`. A result is kept for
 * `cacheMs`, so the status page can't turn into a stream of requests.
 */
export const createAddressCheck = ({
  fetch = globalThis.fetch,
  timeoutMs = 5_000,
  cacheMs = 60_000,
  now = Date.now,
}: AddressCheckOptions = {}): ((address: string) => Promise<CheckResult>) => {
  let cached: { address: string; at: number; result: Promise<CheckResult> } | undefined;
  return (address) => {
    if (cached?.address === address && now() - cached.at < cacheMs) return cached.result;
    const result = ask(address, fetch, timeoutMs);
    cached = { address, at: now(), result };
    return result;
  };
};
