import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { expect, it } from 'vitest';
import { createFilmModule } from './film-module.js';
import { filmItem } from './testing/film.js';

it('puts the film parts together', () => {
  const metadata = new FakeMetadataProvider();
  const films = createFilmModule({ metadata });
  expect(films.id).toBe('film');
  expect(films.metadata).toBe(metadata);

  const item = filmItem({ title: 'Heat', year: 1995 });
  const release = films.parser.parse('Heat.1995.1080p.BluRay.x264-GRP');
  expect(films.matchRelease(release, item)).toEqual({ matches: true, episodes: [] });
  expect(films.buildQueries(item, { kind: 'title' })).toHaveLength(1);
  const [selected] = films.selectFiles([{ path: 'Heat/heat.mkv', sizeBytes: 5 }], item);
  expect(selected).toBeDefined();
  if (!selected) return;
  expect(films.buildPath({ ...selected, item, release })).toBe(
    'Heat (1995)/Heat (1995) Bluray-1080p.mkv',
  );
});

it('takes another naming format', () => {
  const films = createFilmModule({
    metadata: new FakeMetadataProvider(),
    naming: { folder: '{Movie CleanTitle}', file: '{Movie CleanTitle}' },
  });
  const item = filmItem({ title: 'Heat', year: 1995 });
  const release = films.parser.parse('Heat.1995.1080p.BluRay.x264-GRP');
  expect(
    films.buildPath({ item, release, file: { path: 'x.mkv', sizeBytes: 1 }, episodes: [] }),
  ).toBe('Heat/Heat.mkv');
});

it('names the folder alone, as the path starts', () => {
  const films = createFilmModule({ metadata: new FakeMetadataProvider() });
  const item = filmItem({ title: 'Heat', year: 1995 });
  const release = films.parser.parse('Heat.1995.1080p.BluRay.x264-GRP');
  const request = { item, release, file: { path: 'x.mkv', sizeBytes: 1 }, episodes: [] };
  expect(films.buildFolder?.(request)).toBe('Heat (1995)');
  expect(films.buildPath(request).startsWith('Heat (1995)/')).toBe(true);
});
