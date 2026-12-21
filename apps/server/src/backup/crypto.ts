import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { z } from 'zod';

/** How a backup's key is made from its passphrase. Stored in the manifest, never the key. */
export const KdfSchema = z.strictObject({
  name: z.literal('scrypt'),
  salt: z.base64(),
  N: z
    .number()
    .int()
    .min(2 ** 14),
  r: z.number().int().min(1),
  p: z.number().int().min(1),
});
export type Kdf = z.infer<typeof KdfSchema>;

// About 64 MiB and a few hundred milliseconds, once per backup or restore.
const defaults = { N: 2 ** 16, r: 8, p: 1 };

/** A sealed value starts with this, so it can't be taken for a real key. */
export const sealedPrefix = 'arrhub-sealed:v1:';

/** A passphrase that doesn't open what it should. */
export class WrongPassphraseError extends Error {
  override readonly name = 'WrongPassphraseError';
  constructor() {
    super("The passphrase doesn't match the one this backup was made with");
  }
}

export const newKdf = (): Kdf => ({
  name: 'scrypt',
  salt: randomBytes(16).toString('base64'),
  ...defaults,
});

/** The AES-256 key for a passphrase. Held in memory only. */
export const deriveKey = (passphrase: string, { salt, N, r, p }: Kdf): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(
      passphrase.normalize('NFC'),
      Buffer.from(salt, 'base64'),
      32,
      { N, r, p, maxmem: 256 * N * r },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });

/** Encrypts a value with AES-256-GCM: prefix, then the IV, tag and ciphertext in base64. */
export const seal = (key: Buffer, value: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64'));
  return `${sealedPrefix}${parts.join(':')}`;
};

export const isSealed = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(sealedPrefix);

/** Decrypts what `seal` made. A wrong key fails GCM's check and throws WrongPassphraseError. */
export const unseal = (key: Buffer, sealed: string): string => {
  const [iv, tag, data] = sealed
    .slice(sealedPrefix.length)
    .split(':')
    .map((part) => Buffer.from(part, 'base64'));
  if (!iv || !tag || !data) throw new Error('A sealed value in the backup is damaged');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    throw new WrongPassphraseError();
  }
};

// Sealed in the manifest, so a wrong passphrase is caught before anything changes.
const checkText = 'arrhub backup';

export const makeCheck = (key: Buffer): string => seal(key, checkText);

export const verifyCheck = (key: Buffer, check: string): void => {
  if (unseal(key, check) !== checkText) throw new WrongPassphraseError();
};
