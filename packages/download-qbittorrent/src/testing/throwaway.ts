/** Checks the address of a test server, so a mistake can't point the tests at a real one. */
export function throwawayUrl(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (url?.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('These tests only run against a throwaway qBittorrent on localhost');
  }
  return url.href;
}
