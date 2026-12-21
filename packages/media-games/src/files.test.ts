import { expect, it } from 'vitest';
import { selectGameFiles } from './files.js';

it('keeps the release as released, without links, leftovers and samples', () => {
  const files = [
    'Starfall.Odyssey-GRP/grp-starfall.rar',
    'Starfall.Odyssey-GRP/grp-starfall.r00',
    'Starfall.Odyssey-GRP/grp-starfall.nfo',
    'Starfall.Odyssey-GRP/grp-starfall.sfv',
    'Starfall.Odyssey-GRP/Crack/game.dll',
    'Starfall.Odyssey-GRP/Visit our site.url',
    'Starfall.Odyssey-GRP/Thumbs.db',
    'Starfall.Odyssey-GRP/Sample/sample.mkv',
  ].map((path) => ({ path, sizeBytes: 1 }));
  expect(selectGameFiles(files).map(({ file }) => file.path)).toEqual(
    files.slice(0, 5).map(({ path }) => path),
  );
  expect(selectGameFiles(files).every(({ episodes }) => episodes.length === 0)).toBe(true);
});
