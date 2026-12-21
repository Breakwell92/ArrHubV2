import { readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { MediaType } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import type { AttentionList } from '@arrhub/search';
import type { FastifyBaseLogger } from 'fastify';
import { generalSettingsKey, readSettings } from './general.js';

/** The media types whose downloads are imported into a library folder. */
export const libraryTypes = ['film', 'series', 'anime'] as const satisfies readonly MediaType[];
export type LibraryType = (typeof libraryTypes)[number];

/** The folder names that clearly hold one type, in lower case with one space between words. */
const folderNames: Record<LibraryType, readonly string[]> = {
  film: ['films', 'movies', 'film', 'movie'],
  series: ['tv', 'series', 'shows', 'tv shows'],
  anime: ['anime'],
};

/** "TV.Shows", "tv_shows" and "TV  Shows" all read "tv shows". */
const normalise = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s._-]+/g, ' ');

/** The type a folder's own name clearly says it holds, if any. */
export const typeNamed = (name: string): LibraryType | undefined => {
  const normal = normalise(name);
  return libraryTypes.find((type) => folderNames[type].includes(normal));
};

/** The names of the folders directly inside a folder. Links are left out, as they can lead out. */
export type ListFolders = (folder: string) => Promise<string[]>;

const listFolders: ListFolders = async (folder) =>
  (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();

export interface Detection {
  /** One folder for each type that had none and has exactly one candidate. */
  chosen: { mediaType: LibraryType; path: string }[];
  /** Types with more than one candidate, which are left for the user. */
  ambiguous: { mediaType: LibraryType; candidates: string[] }[];
  /** Media roots that couldn't be read. */
  unreadable: { root: string; message: string }[];
}

/**
 * Finds a library folder for each type in `wanted` among the media roots. A root whose own name
 * says the type wins; otherwise a folder directly inside a root whose name says no type. Only one
 * level is listed, and nothing outside the roots. With two candidates for a type, none is chosen.
 */
export const detectLibraryFolders = async ({
  roots,
  wanted,
  list = listFolders,
}: {
  roots: readonly string[];
  wanted: readonly LibraryType[];
  list?: ListFolders;
}): Promise<Detection> => {
  const detection: Detection = { chosen: [], ambiguous: [], unreadable: [] };
  if (wanted.length === 0) return detection;
  const unique = [...new Map(roots.map((root) => [resolve(root), root])).values()];
  const named = unique.map((root) => ({ root, type: typeNamed(basename(resolve(root))) }));

  // A root named for a type is that type's folder, so its own folders aren't looked through.
  let inside: Promise<{ path: string; type: LibraryType }[]> | undefined;
  const subfolders = () =>
    (inside ??= (async () => {
      const found: { path: string; type: LibraryType }[] = [];
      for (const { root } of named.filter(({ type }) => type === undefined)) {
        let names: string[];
        try {
          names = await list(root);
        } catch (error) {
          detection.unreadable.push({ root, message: (error as Error).message });
          continue;
        }
        for (const name of names) {
          const type = typeNamed(name);
          if (type) found.push({ path: join(root, name), type });
        }
      }
      return found;
    })());

  for (const mediaType of wanted) {
    let candidates = named.filter(({ type }) => type === mediaType).map(({ root }) => root);
    if (candidates.length === 0) {
      candidates = (await subfolders())
        .filter(({ type }) => type === mediaType)
        .map(({ path }) => path);
    }
    if (candidates.length === 1 && candidates[0] !== undefined) {
      detection.chosen.push({ mediaType, path: candidates[0] });
    } else if (candidates.length > 1) {
      detection.ambiguous.push({ mediaType, candidates });
    }
  }
  return detection;
};

/** The library types with no media folder in the settings. */
export const missingLibraryTypes = (database: Database): LibraryType[] => {
  const saved = new Set(readSettings(database).mediaFolders.map(({ mediaType }) => mediaType));
  return libraryTypes.filter((type) => !saved.has(type));
};

/**
 * Saves a library folder for each type that has none, from the configured media roots, and logs
 * what it chose and what it left. Without configured roots it does nothing: then the saved media
 * folders are the roots, and there is nowhere else to look.
 */
export const setUpLibraryFolders = async ({
  roots,
  database,
  log,
  list,
}: {
  roots: readonly string[];
  database: Database;
  log: FastifyBaseLogger;
  list?: ListFolders;
}): Promise<Detection> => {
  const wanted = roots.length === 0 ? [] : missingLibraryTypes(database);
  const detection = await detectLibraryFolders({ roots, wanted, ...(list && { list }) });
  for (const { root, message } of detection.unreadable) {
    log.warn({ root, err: message }, 'A media root could not be read to find library folders');
  }
  for (const { mediaType, candidates } of detection.ambiguous) {
    log.warn(
      { mediaType, candidates },
      `Several folders could hold ${mediaType}, so none was chosen. Choose one in the settings.`,
    );
  }
  // Read again, so a folder saved meanwhile is kept and its type is left alone.
  const settings = readSettings(database);
  const saved = new Set(settings.mediaFolders.map(({ mediaType }) => mediaType));
  const chosen = detection.chosen.filter(({ mediaType }) => !saved.has(mediaType));
  if (chosen.length > 0) {
    database.settings.set(generalSettingsKey, {
      ...settings,
      mediaFolders: [...settings.mediaFolders, ...chosen],
    });
    for (const { mediaType, path } of chosen) {
      log.info(
        { mediaType, path },
        `Chose ${path} as the ${mediaType} folder, from the media roots`,
      );
    }
  }
  return { ...detection, chosen };
};

const withArticle = (type: LibraryType) => (type === 'anime' ? 'an anime' : `a ${type}`);

/** Such as "film, series and anime". */
const listed = (types: readonly string[]) =>
  types.length < 2
    ? (types[0] ?? '')
    : `${types.slice(0, -1).join(', ')} and ${types.at(-1) ?? ''}`;

/** What the Needs attention item says for the types without a folder. */
export const missingFolderMessage = (missing: readonly LibraryType[]): string => {
  const [only] = missing;
  if (missing.length === 1 && only !== undefined) {
    const type = `${only.charAt(0).toUpperCase()}${only.slice(1)}`;
    return `Choose ${withArticle(only)} folder in Settings > Media folders. ${type} downloads are not imported until there is one.`;
  }
  return `Choose ${listed(missing)} folders in Settings > Media folders. Their downloads are not imported until there are.`;
};

/**
 * Raises Needs attention while a library type has no media folder, refreshing it when the types
 * change, and resolves it once each has one.
 */
export const checkLibraryFolders = (database: Database, attention: AttentionList): void => {
  const missing = missingLibraryTypes(database);
  const open = attention.list({ resolved: false, kind: ['media_folder_missing'] }).items;
  if (missing.length === 0) {
    for (const item of open) attention.resolve(item.id);
    return;
  }
  const message = missingFolderMessage(missing);
  // An open item that already says the same isn't announced again.
  if (open.some((item) => item.message === message)) return;
  attention.raise({ kind: 'media_folder_missing', message, offers: [] });
};
