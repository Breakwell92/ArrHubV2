/** What bencode can hold. Strings are written as UTF-8. */
export type Bencoded = number | string | Uint8Array | Bencoded[] | { [key: string]: Bencoded };

/** Writes a value as bencode, with dictionary keys sorted by their bytes as the format needs. */
export function bencode(value: Bencoded): Buffer {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw new Error('bencode only has whole numbers');
    return Buffer.from(`i${String(value)}e`);
  }
  if (typeof value === 'string') return bencode(Buffer.from(value));
  if (value instanceof Uint8Array) {
    return Buffer.concat([Buffer.from(`${String(value.length)}:`), value]);
  }
  if (Array.isArray(value))
    return Buffer.concat([Buffer.from('l'), ...value.map(bencode), Buffer.from('e')]);
  const keys = Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const parts = keys.flatMap((key) => [bencode(key), bencode(value[key] as Bencoded)]);
  return Buffer.concat([Buffer.from('d'), ...parts, Buffer.from('e')]);
}
