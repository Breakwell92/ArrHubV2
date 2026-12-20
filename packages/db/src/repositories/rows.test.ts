import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { settings } from '../schema/settings.js';
import { applyPatch, columnsExcept, filters, fromRow, toRow } from './rows.js';

describe('rows', () => {
  it('applies a patch: undefined keeps, null clears, anything else replaces', () => {
    expect(applyPatch({ a: 1, b: 2, c: 3 }, { a: undefined, b: null, c: 0 })).toEqual({
      a: 1,
      c: 0,
    });
  });

  it('turns empty columns into absent fields, and refuses a row the schema refuses', () => {
    const schema = z.strictObject({ a: z.number(), b: z.string().optional() });
    expect(fromRow(schema, { a: 0, b: null })).toEqual({ a: 0 });
    expect(() => fromRow(schema, { a: null })).toThrow();
  });

  it('makes a complete row, without unknown fields or the columns to keep', () => {
    expect(toRow(settings, { key: 'a', extra: 1 })).toEqual({
      key: 'a',
      value: null,
      updatedAt: null,
    });
    expect(toRow(settings, { key: 'a' }, ['value'])).toEqual({ key: 'a', updatedAt: null });
  });

  it('leaves columns out of a selection', () => {
    expect(Object.keys(columnsExcept(settings, 'value'))).toEqual(['key', 'updatedAt']);
  });

  it('drops the filters that are off', () => {
    expect(filters(false, undefined)).toEqual([]);
  });
});
