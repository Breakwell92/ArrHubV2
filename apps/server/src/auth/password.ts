import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// OWASP's scrypt settings for 64 MB of memory. Kept with each hash, so they can be raised later.
const cost = { N: 2 ** 16, r: 8, p: 2 };
const keyLength = 32;

const derive = (password: string, salt: Buffer, { N, r, p }: typeof cost): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    // Phones may type the same letter in different ways, and NFKC makes them one.
    scrypt(
      password.normalize('NFKC'),
      salt,
      keyLength,
      { N, r, p, maxmem: 256 * N * r },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const key = await derive(password, salt, cost);
  const { N, r, p } = cost;
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join('$');
};

let nobody: Promise<string> | undefined;

/**
 * Whether the password is the one that was hashed. With no hash it does the same work and says no,
 * so the time it takes doesn't tell which names exist.
 */
export const checkPassword = async (
  password: string,
  stored: string | undefined,
): Promise<boolean> => {
  nobody ??= hashPassword(randomBytes(16).toString('hex'));
  const [scheme, N, r, p, salt = '', key = ''] = (stored ?? (await nobody)).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await derive(password, Buffer.from(salt, 'base64url'), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  const same = expected.length === actual.length && timingSafeEqual(expected, actual);
  return same && stored !== undefined;
};
