import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { MappingListError, parseAnimeList } from './anime-lists.js';
import { parseFribbList } from './fribb.js';
import { AnimeMapping } from './mapping.js';
import type { MappedAnime } from './mapping.js';

/** Anime-Lists' list of AniDB entries placed at TVDB, with season and episode offsets. */
export const animeListsUrl =
  'https://raw.githubusercontent.com/Anime-Lists/anime-lists/master/anime-list.xml';
/** Fribb's list linking AniList ids to AniDB ids. */
export const fribbListUrl =
  'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json';

export const mappingFileName = 'anime-mapping.json';
/** About 2 MB and 8 MB now, so this leaves room to grow and stops a runaway download. */
export const defaultMaxBytes = 64 * 1024 * 1024;
export const defaultTimeoutMs = 2 * 60 * 1000;

/** The current mapping, or undefined before there is one. The matcher reads it at each call. */
export interface AnimeMappingSource {
  current(): AnimeMapping | undefined;
}

export interface AnimeMappingStoreOptions {
  /** Where the joined mapping is kept, such as the data folder's cache. */
  directory: string;
  fetch?: typeof fetch;
  urls?: { animeLists: string; fribb: string };
  /** For each download. */
  timeoutMs?: number;
  /** For each download, after decompressing. */
  maxBytes?: number;
  now?: () => Date;
}

const whole = z.number().int();
const MappedAnimeSchema = z.object({
  anilistId: whole.positive(),
  anidbId: whole.positive(),
  tvdbId: whole.positive(),
  defaultSeason: z.union([whole.nonnegative(), z.literal('absolute')]),
  episodeOffset: whole,
  mappings: z.array(
    z.object({
      tvdbSeason: whole.nonnegative(),
      start: whole.optional(),
      end: whole.optional(),
      offset: whole,
      episodes: z.record(z.string().regex(/^\d+$/), z.array(whole.positive())),
    }),
  ),
});
const CacheFileSchema = z.object({
  version: z.literal(1),
  fetchedAt: z.iso.datetime(),
  anime: z.array(MappedAnimeSchema),
});

/** Reads a response body as text, refusing more than `maxBytes`. */
async function readText(response: Response, maxBytes: number, what: string): Promise<string> {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new MappingListError(`${what} is bigger than ${String(maxBytes)} bytes`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Node's types leave the chunks untyped. A fetch body's are bytes.
  const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  for (let chunk = await reader?.read(); chunk && !chunk.done; chunk = await reader?.read()) {
    size += chunk.value.length;
    // The length it gave may not be true, and it counts compressed bytes.
    if (size > maxBytes) {
      await reader?.cancel();
      throw new MappingListError(`${what} is bigger than ${String(maxBytes)} bytes`);
    }
    chunks.push(chunk.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The community mapping from AniList to TVDB numbering, kept in one file in `directory`. A refresh
 * downloads both lists, joins them and replaces the file. When a refresh fails, the last good copy
 * stays in use, in memory and on disk.
 */
export class AnimeMappingStore implements AnimeMappingSource {
  readonly #file: string;
  readonly #options: Required<Omit<AnimeMappingStoreOptions, 'directory' | 'fetch'>> & {
    fetch: typeof fetch | undefined;
  };
  readonly #directory: string;
  #mapping: AnimeMapping | undefined;
  #fetchedAt: Date | undefined;

  constructor({ directory, fetch, urls, timeoutMs, maxBytes, now }: AnimeMappingStoreOptions) {
    this.#directory = directory;
    this.#file = join(directory, mappingFileName);
    this.#options = {
      fetch,
      urls: urls ?? { animeLists: animeListsUrl, fribb: fribbListUrl },
      timeoutMs: timeoutMs ?? defaultTimeoutMs,
      maxBytes: maxBytes ?? defaultMaxBytes,
      now: now ?? (() => new Date()),
    };
  }

  current(): AnimeMapping | undefined {
    return this.#mapping;
  }

  /** When the mapping in use was downloaded. */
  get fetchedAt(): Date | undefined {
    return this.#fetchedAt;
  }

  /**
   * Loads the copy kept on disk. False when there is none. A file that can't be read is an error,
   * and the mapping in use, if any, stays.
   */
  load(): boolean {
    let text: string;
    try {
      text = readFileSync(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new MappingListError(`${mappingFileName} is not valid JSON`);
    }
    const parsed = CacheFileSchema.safeParse(json);
    if (!parsed.success) throw new MappingListError(`${mappingFileName} is not a mapping file`);
    this.#mapping = new AnimeMapping(parsed.data.anime as MappedAnime[]);
    this.#fetchedAt = new Date(parsed.data.fetchedAt);
    return true;
  }

  /** Downloads both lists, and keeps and uses the result. Throws, changing nothing, on failure. */
  async refresh(signal?: AbortSignal): Promise<AnimeMapping> {
    const [xml, json] = await Promise.all([
      this.#download(this.#options.urls.animeLists, 'the Anime-Lists file', signal),
      this.#download(this.#options.urls.fribb, "Fribb's list", signal),
    ]);
    let links;
    try {
      links = parseFribbList(JSON.parse(json));
    } catch (error) {
      if (error instanceof MappingListError) throw error;
      throw new MappingListError("Fribb's list is not valid JSON");
    }
    const mapping = AnimeMapping.join(parseAnimeList(xml), links);
    if (mapping.size === 0) throw new MappingListError('the lists map no AniList entry to TVDB');

    const fetchedAt = this.#options.now();
    this.#write({ version: 1, fetchedAt: fetchedAt.toISOString(), anime: mapping.entries() });
    this.#mapping = mapping;
    this.#fetchedAt = fetchedAt;
    return mapping;
  }

  async #download(url: string, what: string, signal?: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(this.#options.timeoutMs);
    const fetcher = this.#options.fetch ?? fetch;
    // No redirects: they could lead anywhere.
    const response = await fetcher(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new MappingListError(`${what} could not be fetched: HTTP ${String(response.status)}`);
    }
    return readText(response, this.#options.maxBytes, what);
  }

  /** Writes a new file beside the old one, then swaps them, so a crash leaves one or the other. */
  #write(contents: z.input<typeof CacheFileSchema>): void {
    mkdirSync(this.#directory, { recursive: true });
    const temporary = `${this.#file}.${String(process.pid)}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(contents));
      renameSync(temporary, this.#file);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }
}
