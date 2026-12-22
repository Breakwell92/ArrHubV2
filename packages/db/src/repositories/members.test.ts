import { createHash } from 'node:crypto';
import { HashSchema } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

const hashOf = (text: string) => HashSchema.parse(createHash('sha256').update(text).digest('hex'));
const later = () => new Date(Date.now() + 60_000).toISOString();
const sam = { name: 'Sam', role: 'family', canDownload: true } as const;

describe('MemberRepository', () => {
  it('keeps names unique whatever their case', () => {
    const { id } = database.members.create(sam);
    expect(database.members.isNameTaken(' SAM')).toBe(true);
    expect(database.members.isNameTaken('sam', id)).toBe(false);
    expect(() => database.members.create({ ...sam, name: 'sAm' })).toThrow();
    expect(database.members.update(id, { name: 'Alex' })).toMatchObject({ ...sam, name: 'Alex' });
    expect(database.members.isNameTaken('Sam')).toBe(false);
  });

  it('uses an invite once, and only the latest, until it expires', () => {
    const { id } = database.members.create(sam);
    database.members.setInvite(id, hashOf('old'), later());
    database.members.setInvite(id, hashOf('new'), later());
    expect(database.members.findInvite(hashOf('old'))).toBeUndefined();
    expect(database.members.findInvite(hashOf('new'))?.member.id).toBe(id);
    expect(database.members.acceptInvite(hashOf('new'), 'hash')).toMatchObject({
      id,
      joined: true,
    });
    expect(database.members.acceptInvite(hashOf('new'), 'other')).toBeUndefined();
    expect(database.members.findPassword('sam')).toEqual({ memberId: id, passwordHash: 'hash' });
    database.members.setInvite(id, hashOf('late'), new Date(Date.now() - 1).toISOString());
    expect(database.members.acceptInvite(hashOf('late'), 'other')).toBeUndefined();
  });

  it('takes devices, tokens and invites with a removed person', () => {
    const { id: memberId } = database.members.create(sam);
    const { id: deviceId } = database.devices.create({ memberId, name: 'Phone' });
    database.devices.createToken({ deviceId, tokenHash: hashOf('token') });
    database.members.setInvite(memberId, hashOf('invite'), later());
    expect(database.members.remove(memberId)).toBe(true);
    expect(database.devices.get(deviceId)).toBeUndefined();
    expect(database.devices.findToken(hashOf('token'))).toBeUndefined();
    expect(database.members.findInvite(hashOf('invite'))).toBeUndefined();
    expect(database.members.remove(memberId)).toBe(false);
  });
});
