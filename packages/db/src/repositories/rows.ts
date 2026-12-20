import { getColumns } from 'drizzle-orm';
import type { InferInsertModel, SQL } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { z } from 'zod';

type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T];

/** Changes to a stored object: leave a field out to keep it, or pass null to clear it. */
export type Patch<T> = {
  [K in keyof T]?: K extends OptionalKeys<T> ? T[K] | null : T[K];
};

/** Applies a patch. The result still has to be validated. */
export function applyPatch(current: object, patch: object): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) next[key] = value;
  }
  return withoutNulls(next);
}

/** A database row as a validated domain object. Empty columns become absent fields. */
export function fromRow<Schema extends z.ZodType>(schema: Schema, row: object): z.output<Schema> {
  return schema.parse(withoutNulls(row));
}

/**
 * A domain object as a complete row: absent fields become NULL, and fields with no column of the
 * same name are dropped. Columns in `keep` are left out, so an update doesn't touch them.
 */
export function toRow<Table extends SQLiteTable>(
  table: Table,
  object: object,
  keep: readonly string[] = [],
): InferInsertModel<Table> {
  const values = new Map<string, unknown>(Object.entries(object));
  const names = Object.keys(getColumns(table)).filter((name) => !keep.includes(name));
  return Object.fromEntries(
    names.map((name) => [name, values.get(name) ?? null]),
  ) as InferInsertModel<Table>;
}

/** A table's columns without the ones that aren't part of its domain object. */
export function columnsExcept<
  Table extends SQLiteTable,
  Name extends keyof Table['_']['columns'] & string,
>(table: Table, ...names: Name[]): Omit<Table['_']['columns'], Name> {
  const kept = Object.entries(getColumns(table)).filter(
    ([name]) => !names.some((dropped) => dropped === name),
  );
  return Object.fromEntries(kept) as Omit<Table['_']['columns'], Name>;
}

/** Drops the filters that weren't asked for. */
export function filters(...conditions: (SQL | false | undefined)[]): SQL[] {
  return conditions.filter((condition) => condition !== undefined && condition !== false);
}

function withoutNulls(row: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
}
