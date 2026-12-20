import type { IsoDate } from '@arrhub/contracts';

/** The server's date, as air dates are written. */
export const localDate = (now = new Date()): IsoDate =>
  [
    String(now.getFullYear()).padStart(4, '0'),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
