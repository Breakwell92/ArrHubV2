import { DeviceIdSchema, MediaFileIdSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { LinkSigner } from './links.js';

const fileId = MediaFileIdSchema.parse('00000000-0000-4000-8000-000000000001');
const otherFileId = MediaFileIdSchema.parse('00000000-0000-4000-8000-000000000002');
const deviceId = DeviceIdSchema.parse('00000000-0000-4000-8000-0000000000d1');
const token = 'an-admin-token-for-tests';
const hour = 60 * 60_000;

describe('LinkSigner', () => {
  let time = Date.parse('2026-12-20T12:00:00Z');
  const signer = new LinkSigner(token, () => time);

  it('signs a link that is right until it expires', () => {
    const { signature, expiresAt } = signer.sign(fileId, deviceId, hour);
    expect(expiresAt).toBe('2026-12-20T13:00:00.000Z');
    expect(signature).toMatch(/^\d+\.[\w-]+\.[\w-]+$/);
    expect(signer.verify(fileId, signature)).toBe(deviceId);
    expect(signer.verify(fileId, signer.sign(fileId, 'admin', hour).signature)).toBe('admin');
    time += hour - 1000;
    expect(signer.verify(fileId, signature)).toBe(deviceId);
    time += 1000;
    expect(signer.verify(fileId, signature)).toBeUndefined();
  });

  it('refuses a link for another file, or that was changed', () => {
    const { signature } = signer.sign(fileId, deviceId, hour);
    const [expires = '', owner = '', mac = ''] = signature.split('.');
    expect(signer.verify(otherFileId, signature)).toBeUndefined();
    const later = String(Number(expires) + 3600);
    for (const changed of [
      `${later}.${owner}.${mac}`,
      `${expires}.admin.${mac}`,
      `${expires}.${owner}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`,
      `${expires}.${owner}.${mac}.more`,
      `${expires}.${owner}`,
      '',
    ]) {
      expect(signer.verify(fileId, changed)).toBeUndefined();
    }
  });

  it('refuses a link from another key', () => {
    const { signature } = new LinkSigner('another-admin-token-1', () => time).sign(
      fileId,
      'admin',
      hour,
    );
    expect(signer.verify(fileId, signature)).toBeUndefined();
    const keyless = new LinkSigner(undefined, () => time);
    expect(keyless.verify(fileId, keyless.sign(fileId, 'admin', hour).signature)).toBe('admin');
  });
});
