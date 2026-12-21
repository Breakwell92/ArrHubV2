import { describe, expect, it } from 'vitest';
import {
  deriveKey,
  isSealed,
  makeCheck,
  newKdf,
  seal,
  unseal,
  verifyCheck,
  WrongPassphraseError,
} from './crypto.js';

describe('sealing secrets', () => {
  it('opens what it sealed with the same passphrase, and nothing else', async () => {
    const kdf = newKdf();
    const key = await deriveKey('correct horse battery', kdf);
    const sealed = seal(key, 'sk-very-secret');
    expect(isSealed(sealed)).toBe(true);
    expect(sealed).not.toContain('sk-very-secret');
    // A new IV each time.
    expect(seal(key, 'sk-very-secret')).not.toBe(sealed);
    expect(unseal(key, sealed)).toBe('sk-very-secret');

    const wrong = await deriveKey('wrong passphrase', kdf);
    expect(() => unseal(wrong, sealed)).toThrow(WrongPassphraseError);
    expect(() => {
      verifyCheck(wrong, makeCheck(key));
    }).toThrow(WrongPassphraseError);
    expect(() => {
      verifyCheck(key, makeCheck(key));
    }).not.toThrow();
  });

  it('makes a different key with a different salt', async () => {
    const one = await deriveKey('same', newKdf());
    const two = await deriveKey('same', newKdf());
    expect(one.equals(two)).toBe(false);
  });

  it('refuses a sealed value that was changed', async () => {
    const key = await deriveKey('passphrase', newKdf());
    const sealed = seal(key, 'secret');
    const tampered = `${sealed.slice(0, -4)}AAA=`;
    expect(() => unseal(key, tampered)).toThrow();
  });
});
