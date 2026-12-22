const platforms: [pattern: RegExp, name: string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Macintosh/, 'Mac'],
  [/CrOS/, 'Chromebook'],
  [/Linux/, 'Linux'],
];
// Most browsers also name the ones they come from, so the order counts.
const browsers: [pattern: RegExp, name: string][] = [
  [/Edg/, 'Edge'],
  [/OPR/, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS/, 'Chrome'],
  [/Safari/, 'Safari'],
];

/** What this device is called in the list of devices, such as Chrome on Android. */
export const describeDevice = (userAgent: string): { name: string; platform?: string } => {
  const find = (names: [RegExp, string][]) =>
    names.find(([pattern]) => pattern.test(userAgent))?.[1];
  const platform = find(platforms);
  const browser = find(browsers) ?? 'Browser';
  return platform === undefined
    ? { name: browser }
    : { name: `${browser} on ${platform}`, platform };
};
