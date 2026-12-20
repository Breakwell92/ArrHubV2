import { createHash } from 'node:crypto';
import { HashSchema } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

const hashOf = (token: string) =>
  HashSchema.parse(createHash('sha256').update(token).digest('hex'));
const tokenHash = hashOf('token');
const otherHash = hashOf('other');

describe('DeviceRepository', () => {
  it('stores devices, newest first', () => {
    const phone = database.devices.create({ name: 'Phone', platform: 'Android' });
    const laptop = database.devices.create({ name: 'Laptop' });
    expect(database.devices.get(phone.id)).toEqual(phone);
    expect(database.devices.list()).toEqual([laptop, phone]);
  });

  it('finds a token by its hash, with its expiry in UTC', () => {
    const { id: deviceId } = database.devices.create({ name: 'Phone' });
    const token = database.devices.createToken({
      deviceId,
      tokenHash: HashSchema.parse(tokenHash.toUpperCase()),
      expiresAt: '2027-01-01T01:00:00+01:00',
    });
    expect(token).toMatchObject({ deviceId, tokenHash, expiresAt: '2027-01-01T00:00:00.000Z' });
    expect(database.devices.findToken(tokenHash)).toEqual(token);
    expect(database.devices.findToken(otherHash)).toBeUndefined();
    expect(() => database.devices.createToken({ deviceId, tokenHash })).toThrow();
  });

  it('records use on the token and its device', () => {
    const { id: deviceId } = database.devices.create({ name: 'Phone' });
    const token = database.devices.createToken({ deviceId, tokenHash });
    database.devices.touchToken(token.id);
    const usedAt = database.devices.findToken(tokenHash)?.lastUsedAt;
    expect(usedAt).toBeTypeOf('string');
    expect(database.devices.get(deviceId)?.lastSeenAt).toBe(usedAt);
  });

  it('revokes one device with its tokens, and no other', () => {
    const phone = database.devices.create({ name: 'Phone' });
    const laptop = database.devices.create({ name: 'Laptop' });
    database.devices.createToken({ deviceId: phone.id, tokenHash });
    database.devices.createToken({ deviceId: laptop.id, tokenHash: otherHash });
    expect(database.devices.revoke(phone.id)?.revoked).toBe(true);
    expect(database.devices.findToken(tokenHash)?.revokedAt).toBeTypeOf('string');
    expect(database.devices.findToken(otherHash)).not.toHaveProperty('revokedAt');
    expect(database.devices.get(laptop.id)).toEqual(laptop);
  });
});
