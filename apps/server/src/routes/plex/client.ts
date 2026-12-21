import type { PlexSection } from '@arrhub/contracts';
import { z } from 'zod';

export interface PlexConnection {
  url: string;
  token: string;
}

export type Fetch = typeof fetch;

const timeoutMs = 10_000;

/** Plex's answer to /library/sections, as JSON. Only the parts used here. */
const SectionsAnswerSchema = z.object({
  MediaContainer: z.object({
    Directory: z
      .array(
        z.object({
          key: z.coerce.string(),
          title: z.string(),
          type: z.string(),
          Location: z.array(z.object({ path: z.string() })).default([]),
        }),
      )
      .default([]),
  }),
});

export class PlexError extends Error {}

const call = async (
  { url, token }: PlexConnection,
  path: string,
  fetcher: Fetch,
): Promise<Response> => {
  let response: Response;
  try {
    response = await fetcher(new URL(path, url.endsWith('/') ? url : `${url}/`), {
      headers: { Accept: 'application/json', 'X-Plex-Token': token },
      // A redirect would carry the token to wherever it points.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new PlexError(
      `Plex didn't answer at ${url}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 401)
    throw new PlexError('Plex refused the token. Give a token from Plex.');
  if (!response.ok) throw new PlexError(`Plex answered ${String(response.status)}`);
  return response;
};

/** Plex's libraries, each with the folders it holds. */
export const listSections = async (
  connection: PlexConnection,
  fetcher: Fetch = fetch,
): Promise<PlexSection[]> => {
  const response = await call(connection, 'library/sections', fetcher);
  const parsed = SectionsAnswerSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new PlexError('That address answered, but not as Plex does');
  return parsed.data.MediaContainer.Directory.map(({ key, title, type, Location }) => ({
    id: key,
    title: title || key,
    type: type || 'unknown',
    folders: Location.map(({ path }) => path).filter((path) => path !== ''),
  }));
};

/** Asks Plex to scan one folder of one library, which it does in the background. */
export const scanFolder = async (
  connection: PlexConnection,
  sectionId: string,
  folder: string,
  fetcher: Fetch = fetch,
): Promise<void> => {
  const query = new URLSearchParams({ path: folder });
  await call(
    connection,
    `library/sections/${encodeURIComponent(sectionId)}/refresh?${query.toString()}`,
    fetcher,
  );
};

/** Forward slashes, no trailing slash, and a Windows path (C:\…) in lower case, as Windows ignores case. */
const tidy = (path: string) => {
  const forward = path.replaceAll('\\', '/').replace(/\/+$/, '');
  return /^[a-z]:(\/|$)/i.test(forward) ? forward.toLowerCase() : forward;
};

/** Whether the path is the folder or inside it, with either slash. */
export const holds = (folder: string, path: string): boolean => {
  const top = tidy(folder);
  const target = tidy(path);
  return target === top || target.startsWith(`${top}/`);
};

/** The library whose folder holds the path. The deepest folder wins. */
export const sectionFor = (
  sections: readonly PlexSection[],
  path: string,
): PlexSection | undefined => {
  let best: { section: PlexSection; length: number } | undefined;
  for (const section of sections) {
    for (const folder of section.folders.map(tidy)) {
      if (!holds(folder, path)) continue;
      if (!best || folder.length > best.length) best = { section, length: folder.length };
    }
  }
  return best?.section;
};
