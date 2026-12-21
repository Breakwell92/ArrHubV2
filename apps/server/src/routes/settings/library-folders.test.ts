import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMemoryDatabase } from '@arrhub/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../app/log.js';
import { readSettings } from './general.js';
import {
  detectLibraryFolders,
  libraryTypes,
  missingFolderMessage,
  setUpLibraryFolders,
  typeNamed,
} from './library-folders.js';
import type { ListFolders } from './library-folders.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A temporary folder holding these folders, as paths relative to it. */
const tree = async (...folders: string[]) => {
  const base = await mkdtemp(join(tmpdir(), 'arrhub-library-folders-'));
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  for (const folder of folders) await mkdir(join(base, folder), { recursive: true });
  return base;
};

/** Lists folders as the real listing does, recording each folder it was asked for. */
const recording = () => {
  const listed: string[] = [];
  const list: ListFolders = async (folder) => {
    listed.push(folder);
    return (await readdir(folder, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name);
  };
  return { listed, list };
};

const all = libraryTypes;

describe('typeNamed', () => {
  it('reads the usual names for each type, in any case and spacing', () => {
    for (const name of ['Films', 'MOVIES', 'film', 'Movie']) expect(typeNamed(name)).toBe('film');
    for (const name of ['TV', 'Series', 'shows', 'TV Shows', 'tv_shows', 'TV.Shows']) {
      expect(typeNamed(name)).toBe('series');
    }
    expect(typeNamed('Anime')).toBe('anime');
  });

  it('reads nothing into other names', () => {
    for (const name of ['Downloads', 'Media', 'Films 4K', 'Movies-old', 'Music', 'Animation', '']) {
      expect(typeNamed(name)).toBeUndefined();
    }
  });
});

describe('detectLibraryFolders', () => {
  it('finds each type in a folder of a media root', async () => {
    const root = await tree('Movies', 'TV Shows', 'Anime', 'Downloads');
    const found = await detectLibraryFolders({ roots: [root], wanted: all });
    expect(found.chosen).toEqual([
      { mediaType: 'film', path: join(root, 'Movies') },
      { mediaType: 'series', path: join(root, 'TV Shows') },
      { mediaType: 'anime', path: join(root, 'Anime') },
    ]);
    expect(found.ambiguous).toEqual([]);
  });

  it('takes a root named for a type as that type, without looking inside it', async () => {
    const base = await tree('films/Anime', 'media/TV', 'media/Anime');
    const { listed, list } = recording();
    const films = join(base, 'films');
    const media = join(base, 'media');
    const found = await detectLibraryFolders({ roots: [films, media], wanted: all, list });
    expect(found.chosen).toEqual([
      { mediaType: 'film', path: films },
      { mediaType: 'series', path: join(media, 'TV') },
      { mediaType: 'anime', path: join(media, 'Anime') },
    ]);
    expect(listed).toEqual([media]);
  });

  it('chooses nothing for a type with two candidates', async () => {
    const base = await tree('one/Movies', 'one/Films', 'one/Anime', 'two/TV', 'three/Series');
    const roots = ['one', 'two', 'three'].map((name) => join(base, name));
    const found = await detectLibraryFolders({ roots, wanted: all });
    expect(found.chosen).toEqual([{ mediaType: 'anime', path: join(base, 'one', 'Anime') }]);
    expect(found.ambiguous).toEqual([
      { mediaType: 'film', candidates: [join(base, 'one', 'Films'), join(base, 'one', 'Movies')] },
      { mediaType: 'series', candidates: [join(base, 'two', 'TV'), join(base, 'three', 'Series')] },
    ]);
  });

  it('chooses nothing when two roots are named for the same type', async () => {
    const base = await tree('a/Movies', 'b/Movies');
    const roots = [join(base, 'a', 'Movies'), join(base, 'b', 'Movies')];
    const found = await detectLibraryFolders({ roots, wanted: ['film'] });
    expect(found.chosen).toEqual([]);
    expect(found.ambiguous).toEqual([{ mediaType: 'film', candidates: roots }]);
  });

  it('finds nothing where nothing is named for a type', async () => {
    const root = await tree('Downloads', 'Music', 'Films 4K');
    await writeFile(join(root, 'Movies'), 'a file, not a folder');
    expect(await detectLibraryFolders({ roots: [root], wanted: all })).toEqual({
      chosen: [],
      ambiguous: [],
      unreadable: [],
    });
  });

  it('looks only at the roots, one level down', async () => {
    const base = await tree('root/media/Movies', 'root/Stuff', 'Movies', 'TV');
    const root = join(base, 'root');
    const { listed, list } = recording();
    const found = await detectLibraryFolders({ roots: [root], wanted: all, list });
    // Neither the folders next to the root nor those two levels down.
    expect(found.chosen).toEqual([]);
    expect(listed).toEqual([root]);
  });

  it('lists nothing when every type has a folder', async () => {
    const root = await tree('Movies');
    const list = vi.fn<ListFolders>();
    const found = await detectLibraryFolders({ roots: [root], wanted: [], list });
    expect(found.chosen).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });

  it('reports a root it cannot read, and carries on', async () => {
    const base = await tree('ok/Anime');
    const missing = join(base, 'gone');
    const found = await detectLibraryFolders({ roots: [missing, join(base, 'ok')], wanted: all });
    expect(found.chosen).toEqual([{ mediaType: 'anime', path: join(base, 'ok', 'Anime') }]);
    expect(found.unreadable).toEqual([{ root: missing, message: expect.any(String) as string }]);
  });
});

describe('setUpLibraryFolders', () => {
  const setUp = async (roots: string[], saved: { mediaType: string; path: string }[] = []) => {
    const database = openMemoryDatabase();
    if (saved.length > 0) database.settings.set('general', { mediaFolders: saved });
    const lines: string[] = [];
    const log = createLogger({ write: (line) => lines.push(line) }, 'info', []);
    const result = await setUpLibraryFolders({ roots, database, log });
    return { result, lines, folders: readSettings(database).mediaFolders };
  };

  it('saves what it finds after the folders already saved, and logs it', async () => {
    const root = await tree('Movies', 'TV', 'Anime');
    const { folders, lines } = await setUp([root], [{ mediaType: 'film', path: join(root, 'x') }]);
    // The saved film folder is left alone.
    expect(folders).toEqual([
      { mediaType: 'film', path: join(root, 'x') },
      { mediaType: 'series', path: join(root, 'TV') },
      { mediaType: 'anime', path: join(root, 'Anime') },
    ]);
    expect(lines.join('\n')).toContain(`as the series folder, from the media roots`);
    expect(lines.join('\n')).not.toContain('as the film folder');
  });

  it('logs what it left because it was not sure', async () => {
    const root = await tree('Movies', 'Films');
    const { folders, lines } = await setUp([root]);
    expect(folders).toEqual([]);
    expect(lines.join('\n')).toContain('Several folders could hold film, so none was chosen');
  });

  it('does nothing without configured media roots', async () => {
    const { folders, result } = await setUp([]);
    expect(folders).toEqual([]);
    expect(result.chosen).toEqual([]);
  });
});

describe('missingFolderMessage', () => {
  it('names the types to choose a folder for', () => {
    expect(missingFolderMessage(['film'])).toBe(
      'Choose a film folder in Settings > Media folders. Film downloads are not imported until there is one.',
    );
    expect(missingFolderMessage(['anime'])).toMatch(/^Choose an anime folder /);
    expect(missingFolderMessage(['film', 'series', 'anime'])).toMatch(
      /^Choose film, series and anime folders in Settings > Media folders\./,
    );
  });
});
