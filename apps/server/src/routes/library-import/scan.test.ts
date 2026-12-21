import { join } from 'node:path';
import type { EpisodeId } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { episodesOfFile, readFolderName, topFolder } from './scan.js';

describe('readFolderName', () => {
  it('reads the title and year', () => {
    expect(readFolderName('film', 'Apex (2026)')).toEqual({ title: 'Apex', year: 2026 });
    expect(readFolderName('series', 'The Hunting Wives')).toMatchObject({
      title: 'The Hunting Wives',
    });
  });

  it('falls back to the name', () => {
    expect(readFolderName('film', 'home videos').title).toBeTruthy();
  });
});

describe('topFolder', () => {
  const root = join('/srv', 'Movies');
  it('is the folder directly inside the root that holds the path', () => {
    expect(topFolder(root, join(root, 'Apex (2026)', 'a', 'b.mkv'))).toBe(
      join(root, 'Apex (2026)'),
    );
  });
  it('is nothing for a file in the root itself or outside it', () => {
    expect(topFolder(root, join(root, 'loose.mkv'))).toBeUndefined();
    expect(topFolder(root, join('/srv', 'TV', 'x', 'y.mkv'))).toBeUndefined();
  });
});

describe('episodesOfFile', () => {
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}` as EpisodeId;
  const episodes = [
    { id: id(1), seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1 },
    { id: id(2), seasonNumber: 1, episodeNumber: 2, absoluteNumber: 2 },
    { id: id(3), seasonNumber: 2, episodeNumber: 1, absoluteNumber: 3 },
    { id: id(4), seasonNumber: 0, episodeNumber: 1 },
  ];
  const show = join('/srv', 'TV', 'Show');

  it('reads season and episode from the name', () => {
    expect(episodesOfFile('series', join(show, 'Show.S02E01.1080p.mkv'), episodes)).toEqual([
      id(3),
    ]);
    expect(episodesOfFile('series', join(show, 'Show - S01E01-E02.mkv'), episodes)).toEqual([
      id(1),
      id(2),
    ]);
  });

  it('takes the season from the folder when the name gives none', () => {
    expect(episodesOfFile('series', join(show, 'Season 1', '02 - Title.mkv'), episodes)).toEqual([
      id(2),
    ]);
  });

  it('reads absolute numbers for anime', () => {
    expect(episodesOfFile('anime', join(show, '[Group] Show - 03 [1080p].mkv'), episodes)).toEqual([
      id(3),
    ]);
  });

  it('finds nothing for an extra', () => {
    expect(
      episodesOfFile('series', join(show, 'Extras', 'Behind the scenes.mkv'), episodes),
    ).toEqual([]);
  });
});
