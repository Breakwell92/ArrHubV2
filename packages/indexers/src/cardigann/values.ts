// How Cardigann reads numbers and sizes, after ParseUtil.cs in Jackett and Prowlarr (GPL).

/** A number written with any of `.` and `,` as the decimal point or thousands separator. */
export function readNumber(text: string): number | undefined {
  let digits = /\d[\d.,\s]*/u.exec(text.replace(/[\s\u00a0]/gu, ''))?.[0];
  if (digits === undefined) return undefined;
  digits = digits.replace(/[.,]+$/, '');
  const lastDot = digits.lastIndexOf('.');
  const lastComma = digits.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    // Whichever comes last is the decimal point.
    const [thousands, decimal] = lastDot > lastComma ? [',', '.'] : ['.', ','];
    digits = digits.replaceAll(thousands, '').replace(decimal, '.');
  } else if (lastComma !== -1) {
    digits = /^\d{1,3}(?:,\d{3})+$/.test(digits)
      ? digits.replaceAll(',', '')
      : digits.replace(',', '.');
  } else if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(digits)) {
    digits = digits.replaceAll('.', '');
  }
  const value = Number(digits);
  return Number.isFinite(value) ? value : undefined;
}

/** A count, such as seeders. */
export function readCount(text: string): number | undefined {
  const value = readNumber(text);
  return value === undefined ? undefined : Math.trunc(value);
}

const multipliers: Readonly<Record<string, number>> = {
  k: 1024,
  к: 1024,
  m: 1024 ** 2,
  м: 1024 ** 2,
  g: 1024 ** 3,
  г: 1024 ** 3,
  t: 1024 ** 4,
  т: 1024 ** 4,
};

/** Bytes from a size such as `1.4 GiB` or `700 MB`. A plain number is bytes. Units are 1024. */
export function readSize(text: string): number | undefined {
  const value = readNumber(text);
  if (value === undefined) return undefined;
  // The unit is the first word after the number, such as GB, GiB or ГБ.
  const unit = /\d[\d.,\s\u00a0]*(\p{L}+)/u.exec(text)?.[1]?.toLowerCase() ?? '';
  const isUnit = /^\p{L}i?[bб]$|^\p{L}(?:ilo|ega|iga|era)?bytes?$/u.test(unit);
  const multiplier = (isUnit ? multipliers[unit.charAt(0)] : undefined) ?? 1;
  const bytes = Math.round(value * multiplier);
  return Number.isSafeInteger(bytes) ? bytes : undefined;
}
