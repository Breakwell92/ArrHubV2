import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Device, Hash, RouteAuth } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import type { FastifyRequest } from 'fastify';
import { fail } from '../app/problem.js';

/** Who sent a request. */
export type Caller = { kind: 'admin' } | { kind: 'device'; device: Device };

/** Decides whether the signature in a URL is right. Anything but true refuses the request. */
export type SignedVerifier = (request: FastifyRequest) => boolean | Promise<boolean>;

declare module 'fastify' {
  interface FastifyRequest {
    /** Set on every `device` route, and undefined on the others. */
    caller: Caller | undefined;
  }
}

/** How a device token is stored: the SHA-256 of its text, in lower case hex. */
export const hashToken = (token: string): Hash => createHash('sha256').update(token).digest('hex');

// Often enough for a "last seen" time, without a database write on every request.
const touchEveryMs = 5 * 60_000;

export class Authenticator {
  readonly #adminHash: Buffer | undefined;
  readonly #internalHashes: Buffer[] = [];
  readonly #devices: Database['devices'];
  #verifySigned: SignedVerifier | undefined;

  constructor(adminToken: string | undefined, devices: Database['devices']) {
    this.#adminHash = adminToken === undefined ? undefined : Buffer.from(hashToken(adminToken));
    this.#devices = devices;
  }

  /**
   * A token with the admin's rights for calls the server makes to its own API, such as MCP
   * tools. It lives only in memory and ends when the server stops.
   */
  createInternalToken(): string {
    const token = randomBytes(32).toString('base64url');
    this.#internalHashes.push(Buffer.from(hashToken(token)));
    return token;
  }

  /**
   * Whether the request comes with one of the server's own internal tokens, as MCP and chat tools
   * do, whether or not sign-in is on. Routes for people only, never a model, refuse these.
   */
  isInternal(request: FastifyRequest): boolean {
    const [, token] = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? '') ?? [];
    if (!token) return false;
    const sent = Buffer.from(hashToken(token));
    return this.#internalHashes.some((hash) => timingSafeEqual(hash, sent));
  }

  /** Until a feature calls this, every `signed` route refuses. */
  setSignedVerifier(verify: SignedVerifier): void {
    if (this.#verifySigned) throw new Error('There is already a verifier for signed URLs');
    this.#verifySigned = verify;
  }

  /** Lets the request through or throws a 401, and says who sent it when a token does. */
  async check(request: FastifyRequest, auth: RouteAuth): Promise<Caller | undefined> {
    if (auth === 'none') return undefined;
    if (auth === 'signed') {
      if ((await this.#verifySigned?.(request)) === true) return undefined;
      return fail(401, 'The link is not valid or has expired');
    }
    const [, token] = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? '') ?? [];
    return (token && this.#identify(token)) || fail(401, 'Sign in first');
  }

  #identify(token: string): Caller | undefined {
    const tokenHash = hashToken(token);
    // Hashes have one length, so comparing them takes the same time whatever was sent.
    const sent = Buffer.from(tokenHash);
    if (this.#adminHash && timingSafeEqual(this.#adminHash, sent)) return { kind: 'admin' };
    if (this.#internalHashes.some((hash) => timingSafeEqual(hash, sent))) return { kind: 'admin' };
    const stored = this.#devices.findToken(tokenHash);
    if (!stored || stored.revokedAt !== undefined) return undefined;
    const now = Date.now();
    if (stored.expiresAt !== undefined && Date.parse(stored.expiresAt) <= now) return undefined;
    const device = this.#devices.get(stored.deviceId);
    if (!device || device.revoked) return undefined;
    if (stored.lastUsedAt === undefined || now - Date.parse(stored.lastUsedAt) >= touchEveryMs) {
      this.#devices.touchToken(stored.id);
    }
    return { kind: 'device', device };
  }
}
