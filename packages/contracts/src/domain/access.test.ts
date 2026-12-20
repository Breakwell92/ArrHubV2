import { describe, expect, it } from 'vitest';
import { DeviceSchema, DeviceTokenSchema } from './access.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

describe('DeviceSchema', () => {
  it('accepts a device', () => {
    expect(
      DeviceSchema.safeParse({ id: uuid, name: 'Laptop', revoked: false, createdAt: now }).success,
    ).toBe(true);
  });
  it('rejects empty names', () => {
    expect(
      DeviceSchema.safeParse({ id: uuid, name: '', revoked: false, createdAt: now }).success,
    ).toBe(false);
  });
});

describe('DeviceTokenSchema', () => {
  it('accepts a 64-character token hash', () => {
    expect(
      DeviceTokenSchema.safeParse({
        id: uuid,
        deviceId: uuid,
        tokenHash: 'a'.repeat(64),
        createdAt: now,
      }).success,
    ).toBe(true);
  });
  it('rejects 40-character and raw-looking tokens', () => {
    expect(
      DeviceTokenSchema.safeParse({
        id: uuid,
        deviceId: uuid,
        tokenHash: 'a'.repeat(40),
        createdAt: now,
      }).success,
    ).toBe(false);
    expect(
      DeviceTokenSchema.safeParse({
        id: uuid,
        deviceId: uuid,
        tokenHash: 'raw-token-value',
        createdAt: now,
      }).success,
    ).toBe(false);
  });
});
