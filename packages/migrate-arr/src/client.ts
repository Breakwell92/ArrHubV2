/** A request to an *arr app that failed. The message never holds the API key. */
export class ArrRequestError extends Error {
  override readonly name = 'ArrRequestError';

  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * Reads one *arr app. It can only send GET requests: there is no other method to call, and the
 * one request below is the only one this package makes.
 */
export interface ArrClient {
  readonly get: (path: string, query?: Record<string, string | number>) => Promise<unknown>;
}

export interface ArrClientOptions {
  /** For tests. Whatever it is, it is only ever called with GET. */
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

const statusMessage = (status: number) => {
  if (status === 401 || status === 403) return 'The API key was refused';
  if (status === 404) return 'Not found there. Is the address right?';
  return `It answered ${String(status)}`;
};

/** Checks the address and makes a client for it. Throws ArrRequestError if it isn't usable. */
export const createArrClient = (
  { baseUrl, apiKey }: { baseUrl: string; apiKey: string },
  { fetch = globalThis.fetch, timeoutMs = 30_000 }: ArrClientOptions = {},
): ArrClient => {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new ArrRequestError('The address is not a web address');
  }
  if (!['http:', 'https:'].includes(base.protocol)) {
    throw new ArrRequestError('The address must start with http or https');
  }
  if (base.username || base.password || base.search || base.hash) {
    throw new ArrRequestError('The address must not hold a login, query or fragment');
  }
  const root = base.href.replace(/\/+$/, '');

  const get = async (path: string, query: Record<string, string | number> = {}) => {
    const url = new URL(`${root}/${path.replace(/^\/+/, '')}`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value));
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
        // A redirect could carry the key somewhere else.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ArrRequestError(`Could not reach ${base.host}`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ArrRequestError(statusMessage(response.status), response.status);
    }
    try {
      return await response.json();
    } catch {
      throw new ArrRequestError(`${base.host} did not answer with JSON`);
    }
  };
  return Object.freeze({ get });
};
