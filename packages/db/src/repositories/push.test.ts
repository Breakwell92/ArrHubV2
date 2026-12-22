import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import type { StoredPushSubscription } from './push.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

const phone: StoredPushSubscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/phone',
  keys: {
    p256dh: Buffer.alloc(65, 4).toString('base64url'),
    auth: Buffer.alloc(16, 1).toString('base64url'),
  },
  alerts: ['download_finished', 'needs_attention'],
};

describe('PushSubscriptionRepository', () => {
  it('keeps one subscription for each endpoint', () => {
    const { pushSubscriptions } = database;
    pushSubscriptions.save(phone);
    expect(pushSubscriptions.get(phone.endpoint)).toEqual(phone);
    pushSubscriptions.save({ ...phone, alerts: ['needs_attention'] });
    expect(pushSubscriptions.listFor('needs_attention')).toEqual([
      { ...phone, alerts: ['needs_attention'] },
    ]);
    expect(pushSubscriptions.listFor('download_finished')).toEqual([]);
    pushSubscriptions.delete(phone.endpoint);
    expect(pushSubscriptions.get(phone.endpoint)).toBeUndefined();
  });

  it("leaves out a revoked device's", () => {
    const { devices, pushSubscriptions } = database;
    const device = devices.create({ name: 'Phone' });
    pushSubscriptions.save({ ...phone, deviceId: device.id });
    expect(pushSubscriptions.listFor('needs_attention')).toHaveLength(1);
    devices.revoke(device.id);
    expect(pushSubscriptions.listFor('needs_attention')).toEqual([]);
  });

  it('forgets all of them', () => {
    database.pushSubscriptions.save(phone);
    database.pushSubscriptions.deleteAll();
    expect(database.pushSubscriptions.get(phone.endpoint)).toBeUndefined();
  });
});
