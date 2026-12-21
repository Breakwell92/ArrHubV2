// Talking to an ArrHub server: its address, whether it answers, and the state the tray shows.
import type { SystemStatus } from '@arrhub/contracts';

export type Fetch = typeof fetch;

/**
 * Turns what someone typed into the server's origin, such as `http://192.168.1.10:4848`.
 * A bare host gets http://. Returns undefined when it isn't a web address.
 */
export const normaliseServerUrl = (input: string): string | undefined => {
  const trimmed = input.trim();
  if (trimmed === '') return undefined;
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  // The web UI is served from the root, so a path or query someone pasted is dropped.
  return url.origin;
};

export type HealthCheck = { ok: true } | { ok: false; message: string };

const timeout = (ms: number) => AbortSignal.timeout(ms);

/** Whether an ArrHub server answers at the address: GET /api/health gives `{ status: 'ok' }`. */
export const checkHealth = async (
  fetch: Fetch,
  serverUrl: string,
  ms = 5000,
): Promise<HealthCheck> => {
  let response: Response;
  try {
    response = await fetch(`${serverUrl}/api/health`, { signal: timeout(ms) });
  } catch {
    return {
      ok: false,
      message: `Nothing answers at ${serverUrl}. Check the address and that the server is running.`,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      message: `${serverUrl} answered ${String(response.status)}. Is it an ArrHub server?`,
    };
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body !== 'object' || body === null || (body as { status?: unknown }).status !== 'ok') {
    return { ok: false, message: `${serverUrl} answers, but not as an ArrHub server.` };
  }
  return { ok: true };
};

export interface ServerView {
  state: 'running' | 'unreachable';
  /** Present when /api/system/status could be read. */
  version?: string;
  /** Checks that failed, in words, such as the download client or a low disk. */
  problems: string[];
  /** True when the server wants a sign-in before it says more. */
  signInNeeded?: boolean;
}

const problemsOf = (status: SystemStatus): string[] => {
  const problems: string[] = [];
  const check = (
    label: string,
    result: { ok: boolean; message?: string | undefined } | undefined,
  ) => {
    if (result && !result.ok) problems.push(result.message ?? `${label} isn't working`);
  };
  check('The download client', status.downloadClient);
  check('The VPN', status.vpn);
  check('The Tailscale address', status.tailscale);
  check('ffmpeg', status.tools.ffmpeg);
  check('ffprobe', status.tools.ffprobe);
  for (const disk of status.disks) if (disk.low) problems.push(`${disk.path} is low on space`);
  return problems;
};

/** What the tray shows: GET /api/health, then GET /api/system/status for the version and problems. */
export const readServerView = async (fetch: Fetch, serverUrl: string): Promise<ServerView> => {
  const health = await checkHealth(fetch, serverUrl);
  if (!health.ok) return { state: 'unreachable', problems: [] };
  try {
    const response = await fetch(`${serverUrl}/api/system/status`, { signal: timeout(5000) });
    if (response.status === 401 || response.status === 403) {
      return { state: 'running', problems: [], signInNeeded: true };
    }
    if (!response.ok) return { state: 'running', problems: [] };
    const status = (await response.json()) as SystemStatus;
    return { state: 'running', version: status.version, problems: problemsOf(status) };
  } catch {
    return { state: 'running', problems: [] };
  }
};

/** Screens of the web UI the desktop app sends people to. */
export const webPages = {
  home: '/',
  /** Settings > Download client: connect an existing qBittorrent. */
  downloadClient: '/settings/download-client',
  /** Settings > Import: the read-only import from Radarr, Sonarr and Prowlarr. */
  arrImport: '/settings/import',
} as const;
export type WebPage = keyof typeof webPages;

export const pageUrl = (serverUrl: string, page: WebPage) =>
  new URL(webPages[page], serverUrl).toString();
