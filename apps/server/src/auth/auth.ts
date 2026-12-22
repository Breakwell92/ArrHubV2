import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type {
  Device,
  DeviceId,
  Hash,
  Member,
  MemberRole,
  RouteAccess,
  RouteAuth,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import type { FastifyRequest } from 'fastify';
import { fail } from '../app/problem.js';
import { tokenFromCookie } from './cookie.js';
import { isFromFamilyEntrance } from './entrance.js';

/** Who sent a request. */
export type Caller = { kind: 'admin' } | { kind: 'device'; device: Device; member: Member };

/** What a caller may do. Whoever isn't signed in as a person holds the admin's rights. */
export const roleOf = (caller: Caller | undefined): MemberRole =>
  caller?.kind === 'device' ? caller.member.role : 'admin';

/** What they may do where they are now. On the family entrance, only a person can be an admin. */
export const roleHere = (request: FastifyRequest, caller = request.caller): MemberRole =>
  isFromFamilyEntrance(request) && caller?.kind !== 'device' ? 'member' : roleOf(caller);

export const mayDownload = (member: Member): boolean =>
  member.role === 'admin' || member.canDownload;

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
  readonly #members: Database['members'];
  readonly #open: boolean;
  #verifySigned: SignedVerifier | undefined;

  constructor(
    adminToken: string | undefined,
    { devices, members }: Pick<Database, 'devices' | 'members'>,
  ) {
    // Without an admin token, the main port is open to whoever can reach it, like an app at home or
    // on Tailscale. Setting one turns sign-in on. The family entrance always asks.
    this.#open = adminToken === undefined;
    this.#members = members;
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

  /**
   * Lets the request through or throws, and says who sent it when that is known. On the family
   * entrance, a route for admins only answers 404 to everyone but a person signed in as an admin,
   * and one that is for home only answers 404 to them too.
   */
  async check(
    request: FastifyRequest,
    declared: RouteAuth,
    access?: RouteAccess | 'home',
  ): Promise<Caller | undefined> {
    const outside = isFromFamilyEntrance(request);
    const adminsOnly = access === undefined || access === 'home';
    if (outside && adminsOnly) {
      const person = access === 'home' ? undefined : this.identify(request);
      if (person?.kind !== 'device' || roleOf(person) !== 'admin') return fail(404, 'Not found');
    }
    // A route open to anyone at home, such as posters, still needs a person outside.
    const auth = outside && access !== 'anyone' && declared === 'none' ? 'device' : declared;
    if (auth === 'none') return undefined;
    if (auth === 'signed') {
      if ((await this.#verifySigned?.(request)) === true) return undefined;
      return fail(401, 'The link is not valid or has expired');
    }
    const caller = this.identify(request);
    if (!caller) {
      if (this.#open && !outside) return { kind: 'admin' };
      return fail(401, 'Sign in first');
    }
    // The admin token and the server's own tokens are for home only.
    if (outside && caller.kind === 'admin') return fail(401, 'Sign in first');
    if (adminsOnly && roleOf(caller) !== 'admin') return fail(403, "Your account can't do this");
    return caller;
  }

  /** The person behind a device, unless either has been removed. */
  memberOf(deviceId: DeviceId): Member | undefined {
    const device = this.#devices.get(deviceId);
    if (!device || device.revoked || device.memberId === undefined) return undefined;
    return this.#members.get(device.memberId);
  }

  /** Who sent the request, from its Authorization header or else its cookie. */
  identify(request: FastifyRequest): Caller | undefined {
    const [, sent] = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? '') ?? [];
    const token = sent ?? tokenFromCookie(request);
    return token === undefined ? undefined : this.#identifyToken(token);
  }

  #identifyToken(token: string): Caller | undefined {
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
    const member = this.memberOf(stored.deviceId);
    if (!device || !member) return undefined;
    if (stored.lastUsedAt === undefined || now - Date.parse(stored.lastUsedAt) >= touchEveryMs) {
      this.#devices.touchToken(stored.id);
    }
    return { kind: 'device', device, member };
  }
}
