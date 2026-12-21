import { PluginError, type CallOptions } from '@arrhub/contracts';
import { decodeText, type HttpResponse } from '../torznab/http.js';
import { solve, type Clearance, type SolveRequest } from './flaresolverr.js';

/**
 * Gets an indexer's requests past Cloudflare. A blocked request goes to FlareSolverr, and the
 * cookies and user agent it gets are sent with later requests to the same host until they end.
 */
export class CloudflareGate {
  readonly #flareSolverrUrl: (() => string | undefined) | undefined;
  readonly #clearances = new Map<string, Clearance>();

  /**
   * `flareSolverrUrl` is read on each block, so a change applies at once. Leave it out for an
   * indexer that isn't set to use FlareSolverr.
   */
  constructor(flareSolverrUrl?: () => string | undefined) {
    this.#flareSolverrUrl = flareSolverrUrl;
  }

  /** The headers that carry a clearance for this address, if there is one. */
  readonly headersFor = (url: URL): Record<string, string> | undefined => {
    const clearance = this.#clearances.get(url.hostname);
    if (!clearance) return undefined;
    if (clearance.expiresAt <= Date.now()) {
      this.#clearances.delete(url.hostname);
      return undefined;
    }
    return { cookie: clearance.cookie, 'user-agent': clearance.userAgent };
  };

  /**
   * Sends a request, and when Cloudflare blocks it, gets past through FlareSolverr. With `page`,
   * FlareSolverr fetches the page itself and its copy is the answer. Without, it opens the site's
   * home page for cookies and the request is sent again with them: for downloads, JSON bodies and
   * feeds, which a browser can't hand back as they are.
   */
  async pass(
    url: string,
    send: () => Promise<HttpResponse>,
    page: SolveRequest | undefined,
    options?: CallOptions,
  ): Promise<HttpResponse> {
    const response = await send();
    if (!isChallenge(response)) return response;
    const { hostname, origin } = new URL(url);
    this.#clearances.delete(hostname);
    const address = this.#flareSolverrUrl?.();
    if (address === undefined) {
      const hint = this.#flareSolverrUrl
        ? 'Set the FlareSolverr address in Settings'
        : 'Turn on FlareSolverr for this indexer';
      throw new PluginError('auth', `Cloudflare blocked the request. ${hint}`);
    }
    const solved = await solve(address, page ?? { url: `${origin}/` }, options);
    if (isChallenge(solved)) throw notPast();
    if (solved.clearance?.hostname === hostname) {
      this.#clearances.set(hostname, solved.clearance);
    }
    if (page) return solved;
    if (!this.#clearances.has(hostname)) throw notPast();
    const again = await send();
    if (isChallenge(again)) {
      this.#clearances.delete(hostname);
      throw notPast();
    }
    return again;
  }
}

const notPast = () => new PluginError('auth', 'FlareSolverr could not get past Cloudflare');

/** Cloudflare's challenge, by its header or its page, which some sites send with a 200. */
export function isChallenge(response: HttpResponse): boolean {
  if (response.headers.get('cf-mitigated') === 'challenge') return true;
  // A feed or a JSON answer can name a release "Just a moment...".
  if (/json|xml|bittorrent/i.test(response.headers.get('content-type') ?? '')) return false;
  return /<title>Just a moment\.\.\.<\/title>|\/cdn-cgi\/challenge-platform\//i.test(
    decodeText({ ...response, body: response.body.subarray(0, 20_000) }),
  );
}
