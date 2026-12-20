import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DeviceIdSchema } from '@arrhub/contracts';
import type { DeviceId, MediaFileId } from '@arrhub/contracts';

/** Who asked for a link. A device's links stop working when it is revoked. */
export type LinkOwner = DeviceId | 'admin';

/**
 * Signs links to files, for a `<video>` element or a download, which can't send a token. The
 * signature is `<expiry>.<owner>.<HMAC of file, expiry and owner>`, all in one query value.
 */
export class LinkSigner {
  readonly #key: Buffer;
  readonly #now: () => number;

  /**
   * The key comes from the admin token, so a new token ends every link. Without one, links
   * aren't checked, and a key that lasts until the server stops is enough.
   */
  constructor(adminToken: string | undefined, now: () => number = Date.now) {
    this.#key =
      adminToken === undefined
        ? randomBytes(32)
        : createHmac('sha256', adminToken).update('arrhub file links').digest();
    this.#now = now;
  }

  #mac(fileId: string, expires: string, owner: string): string {
    return createHmac('sha256', this.#key)
      .update(`${fileId}.${expires}.${owner}`)
      .digest('base64url');
  }

  sign(fileId: MediaFileId, owner: LinkOwner, ttlMs: number) {
    const expiresAt = Math.ceil((this.#now() + ttlMs) / 1000);
    const expires = String(expiresAt);
    return {
      signature: `${expires}.${owner}.${this.#mac(fileId, expires, owner)}`,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    };
  }

  /** The owner of a link that is right and not yet expired, or undefined. */
  verify(fileId: string, signature: string): LinkOwner | undefined {
    const [expires = '', owner = '', mac = '', ...rest] = signature.split('.');
    if (rest.length > 0 || !/^\d{1,12}$/.test(expires)) return undefined;
    if (Number(expires) * 1000 <= this.#now()) return undefined;
    const expected = Buffer.from(this.#mac(fileId, expires, owner));
    const sent = Buffer.from(mac);
    if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) return undefined;
    if (owner === 'admin') return owner;
    const device = DeviceIdSchema.safeParse(owner);
    return device.success ? device.data : undefined;
  }
}
