// Which addresses the window may show. The server's own pages stay in the window; anything else
// opens in the system browser, so the app never becomes a browser for other sites.

export type NavigationDecision = 'allow' | 'external' | 'deny';

const parse = (url: string): URL | undefined => {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
};

/** Schemes the system may open. Others, such as file: or javascript:, are refused. */
const externalSchemes = new Set(['http:', 'https:', 'mailto:']);

export const decideNavigation = (serverUrl: string, target: string): NavigationDecision => {
  const server = parse(serverUrl);
  const url = parse(target);
  if (!server || !url) return 'deny';
  if (url.origin === server.origin) return 'allow';
  return externalSchemes.has(url.protocol) ? 'external' : 'deny';
};
