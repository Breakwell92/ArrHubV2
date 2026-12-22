import { randomBytes } from 'node:crypto';
import { problemTypes, sessionRoutes } from '@arrhub/contracts';
import type { Device, Member, Session } from '@arrhub/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { Attempts } from '../../auth/attempts.js';
import { hashToken, mayDownload, roleHere } from '../../auth/auth.js';
import type { Caller } from '../../auth/auth.js';
import { addressKey, clientAddress } from '../../auth/client-address.js';
import { clearSessionCookie, sessionLifetimeMs, setSessionCookie } from '../../auth/cookie.js';
import { checkPassword, hashPassword } from '../../auth/password.js';

const minute = 60_000;
// Each check takes 64 MB for a moment, so only a few run at once.
const maxChecks = 4;

export interface SessionOptions {
  now?: () => number;
}

/** Signing in, out, and with an invite. */
export const createSessionFeature = ({ now }: SessionOptions = {}): Feature =>
  defineFeature(({ route, database, auth, log }) => {
    const { members, devices } = database;
    const byAddress = new Attempts({ free: 5, firstWaitMs: minute, maxWaitMs: 60 * minute }, now);
    // Slower to act, and for less long, so that a stranger can't easily lock a person out.
    const byName = new Attempts({ free: 20, firstWaitMs: minute, maxWaitMs: 15 * minute }, now);
    let checks = 0;

    const refuseFor = (waitMs: number, reply: FastifyReply): never => {
      reply.header('retry-after', String(Math.ceil(waitMs / 1000)));
      return fail(
        429,
        'Too many tries. Wait a while, then try again',
        problemTypes.tooManyAttempts,
      );
    };

    /** One password hash, unless too many are running already. */
    const limited = async <T>(reply: FastifyReply, work: () => Promise<T>): Promise<T> => {
      if (checks >= maxChecks) return refuseFor(1000, reply);
      checks += 1;
      try {
        return await work();
      } finally {
        checks -= 1;
      }
    };

    const sessionOf = (request: FastifyRequest, caller: Caller | undefined): Session =>
      caller?.kind === 'device'
        ? {
            member: caller.member,
            role: roleHere(request, caller),
            canDownload: mayDownload(caller.member),
          }
        : { role: 'admin', canDownload: true };

    /** Gives this browser a token of its own, in place of any it had. */
    const start = (
      member: Member,
      device: Pick<Device, 'name' | 'platform'>,
      request: FastifyRequest,
      reply: FastifyReply,
    ): Session => {
      const before = auth.identify(request);
      if (before?.kind === 'device') devices.revoke(before.device.id);
      const token = randomBytes(32).toString('base64url');
      const created = devices.create({ ...device, memberId: member.id });
      devices.createToken({
        deviceId: created.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + sessionLifetimeMs).toISOString(),
      });
      setSessionCookie(request, reply, token);
      log.info({ memberId: member.id, deviceId: created.id }, 'a device signed in');
      return sessionOf(request, { kind: 'device', device: created, member });
    };

    route(sessionRoutes.get).handle((_input, request) => sessionOf(request, request.caller));

    route(sessionRoutes.signIn).handle(async ({ body }, request, reply) => {
      const address = addressKey(clientAddress(request));
      const name = body.name.normalize('NFKC').toLowerCase();
      const wait = Math.max(byAddress.waitMs(address), byName.waitMs(name));
      if (wait > 0) refuseFor(wait, reply);
      return limited(reply, async () => {
        byAddress.started(address);
        byName.started(name);
        const found = members.findPassword(body.name);
        const right = await checkPassword(body.password, found?.passwordHash);
        // Read again, as they may have been removed while the password was checked.
        const member = found && members.get(found.memberId);
        if (!right || !member) {
          log.warn({ address }, 'a sign-in was refused');
          return fail(401, 'The name or password is not right');
        }
        byAddress.succeeded(address);
        byName.succeeded(name);
        return start(member, body.device, request, reply);
      });
    });

    route(sessionRoutes.signOut).handle((_input, request, reply) => {
      const caller = auth.identify(request);
      if (caller?.kind === 'device') devices.revoke(caller.device.id);
      clearSessionCookie(request, reply);
    });

    /** The invite, or a refusal that counts as a wrong guess. */
    const findInvite = (secret: string, request: FastifyRequest, reply: FastifyReply) => {
      const address = addressKey(clientAddress(request));
      const wait = byAddress.waitMs(address);
      if (wait > 0) refuseFor(wait, reply);
      const invite = members.findInvite(hashToken(secret));
      if (invite) return invite;
      byAddress.started(address);
      log.warn({ address }, 'an invite was refused');
      return fail(404, 'This invite has expired or was already used', problemTypes.inviteInvalid);
    };

    route(sessionRoutes.readInvite).handle(({ body }, request, reply) => {
      const { member, expiresAt } = findInvite(body.secret, request, reply);
      return { name: member.name, expiresAt };
    });

    route(sessionRoutes.acceptInvite).handle(async ({ body }, request, reply) => {
      findInvite(body.secret, request, reply);
      const passwordHash = await limited(reply, () => hashPassword(body.password));
      const member =
        members.acceptInvite(hashToken(body.secret), passwordHash) ??
        fail(404, 'This invite has expired or was already used', problemTypes.inviteInvalid);
      return start(member, body.device, request, reply);
    });
  });

export default createSessionFeature();
