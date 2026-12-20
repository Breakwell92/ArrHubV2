import type { IsoDateTime } from '@arrhub/contracts';
import { customType } from 'drizzle-orm/sqlite-core';

// Stored in UTC with milliseconds, so that text order is time order.
export const dateTime = customType<{ data: IsoDateTime; driverData: string }>({
  dataType: () => 'text',
  toDriver: (value) => new Date(value).toISOString(),
});

// Hex hashes compare equal whatever case they arrive in.
export const hexHash = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: (value) => value.toLowerCase(),
});
