import { randomBytes } from 'node:crypto';
import { deviceRoutes, memberRoutes, problemTypes } from '@arrhub/contracts';
import type { Device, MemberId } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { hashToken } from '../../auth/auth.js';
import { readSettings } from '../settings/general.js';

const lifetimes = { '10_minutes': 10 * 60_000, '1_day': 24 * 60 * 60_000 } as const;

/** The people who may sign in, their invites and their devices. For owners, and only at home. */
export default defineFeature(({ route, database, log }) => {
  const { members, devices } = database;

  const checkName = (name: string | undefined, except?: MemberId) => {
    if (name !== undefined && members.isNameTaken(name, except)) {
      fail(409, `There is already someone called ${name}`, problemTypes.nameTaken);
    }
  };
  const find = (id: MemberId) => members.get(id) ?? fail(404, 'No such person');

  route(memberRoutes.list).handle(() => ({ items: members.list() }));

  route(memberRoutes.create).handle(({ body }) => {
    checkName(body.name);
    const member = members.create(body);
    log.info({ memberId: member.id, role: member.role }, 'a person was added');
    return member;
  });

  route(memberRoutes.update).handle(({ params, body }) => {
    find(params.memberId);
    checkName(body.name, params.memberId);
    log.info({ memberId: params.memberId, role: body.role }, 'a person was changed');
    return members.update(params.memberId, body) ?? fail(404, 'No such person');
  });

  route(memberRoutes.remove).handle(({ params }) => {
    if (!members.remove(params.memberId)) fail(404, 'No such person');
    log.info({ memberId: params.memberId }, 'a person was removed');
  });

  route(memberRoutes.invite).handle(({ params, body }) => {
    const { id } = find(params.memberId);
    const secret = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + lifetimes[body.lifetime]).toISOString();
    members.setInvite(id, hashToken(secret), expiresAt);
    log.info({ memberId: id, expiresAt }, 'an invite was made');
    const { family, tailscale, lan } = readSettings(database).addresses;
    const address = family ?? tailscale ?? lan;
    return { secret, ...(address !== undefined && { address }), expiresAt };
  });

  route(deviceRoutes.list).handle(({ query }) => {
    const [, minus, field] = /^(-?)(.+)$/.exec(query.sort) ?? [];
    const key = field as 'name' | 'createdAt' | 'lastSeenAt';
    const value = (device: Device) =>
      key === 'name' ? device.name.toLowerCase() : (device[key] ?? '');
    const all = devices
      .list()
      .sort((a, b) => value(a).localeCompare(value(b)) * (minus === '-' ? -1 : 1));
    const start = (query.page - 1) * query.pageSize;
    return { items: all.slice(start, start + query.pageSize), total: all.length };
  });

  route(deviceRoutes.revoke).handle(({ params }) => {
    if (!devices.revoke(params.deviceId)) fail(404, 'No such device');
    log.info({ deviceId: params.deviceId }, 'a device was signed out');
  });
});
