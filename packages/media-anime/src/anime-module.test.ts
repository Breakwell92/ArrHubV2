import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { animeReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { createAnimeModule } from './anime-module.js';
import { animeItem, episode, episodes } from './testing/anime.js';
import { fixtureMapping, libraryAnime } from './testing/mapping.js';

const module = createAnimeModule({ metadata: new FakeMetadataProvider({ id: 'anilist' }) });
const frieren = animeItem(
  { title: 'Frieren: Beyond Journey’s End', alternativeTitles: ['Sousou no Frieren'] },
  episodes(28),
);

const path = (name: string, held = frieren.episodes.slice(4, 5), item = frieren) =>
  module.buildPath({
    item,
    release: animeReleaseParser.parse(name),
    file: { path: `${name}.mkv`, sizeBytes: 1 },
    episodes: held,
  });

describe('createAnimeModule', () => {
  it('names the series folder alone, as the path starts', () => {
    const request = {
      item: frieren,
      release: animeReleaseParser.parse('[Group] Sousou no Frieren - 05 (1080p) [WEB]'),
      file: { path: 'a.mkv', sizeBytes: 1 },
      episodes: frieren.episodes.slice(4, 5),
    };
    const folder = module.buildFolder?.(request) ?? '';
    expect(folder).not.toBe('');
    expect(module.buildPath(request).startsWith(`${folder}/`)).toBe(true);
  });

  it('is the anime module, reading names with the anime parser', () => {
    expect(module.id).toBe('anime');
    expect(module.parser).toBe(animeReleaseParser);
    expect(module.metadata.id).toBe('anilist');
    const release = module.parser.parse('[SubsPlease] Sousou no Frieren - 05 (1080p)');
    expect(module.matchRelease(release, frieren)).toMatchObject({ matches: true });
  });

  it("names files with Sonarr's anime format and absolute numbers", () => {
    expect(path('[SubsPlease] Sousou no Frieren - 05 (1080p) [WEB]')).toBe(
      'Frieren - Beyond Journey’s End/Season 1/Frieren - Beyond Journey’s End - S01E05 - 005 - WEBDL-1080p.mkv',
    );
    const titled = [episode(1, 5, { title: 'Phantoms of the Dead' })];
    expect(path('Frieren.S01E05.1080p.WEB.H264-GRP', titled)).toBe(
      'Frieren - Beyond Journey’s End/Season 1/Frieren - Beyond Journey’s End - S01E05 - 005 - Phantoms of the Dead WEBDL-1080p.mkv',
    );
  });

  it('names a batch file by its absolute range', () => {
    expect(path('[Group] Sousou no Frieren - 05-06', frieren.episodes.slice(4, 6))).toMatch(
      / - S01E05-E06 - 005-006\.mkv$/,
    );
  });
});

describe('createAnimeModule with the community mapping', () => {
  const mapping = fixtureMapping();
  let current: typeof mapping | undefined;
  const mapped = createAnimeModule({
    metadata: new FakeMetadataProvider({ id: 'anilist' }),
    mapping: { current: () => current },
  });
  const titles = { title: 'Attack on Titan', alternativeTitles: ['Shingeki no Kyojin S3'] };
  const name = '[Group] Shingeki no Kyojin S3 - 01 (1080p) [WEB]';

  it('matches and names a split cour at its TVDB season and numbers', async () => {
    current = mapping;
    const part = await libraryAnime('104578', mapping, titles);
    const release = mapped.parser.parse(name);
    const match = mapped.matchRelease(release, part);
    expect(match).toMatchObject({ matches: true });
    const held = match.matches ? match.episodes : [];
    expect(
      mapped.buildPath({
        item: part,
        release,
        file: { path: `${name}.mkv`, sizeBytes: 1 },
        episodes: held,
      }),
    ).toBe('Attack on Titan/Season 3/Attack on Titan - S03E13 - 050 - WEBDL-1080p.mkv');
    expect(
      mapped
        .selectFiles([{ path: `${name}.mkv`, sizeBytes: 1 }], part)
        .map((file) => file.episodes.map((e) => e.episodeNumber)),
    ).toEqual([[13]]);
  });

  it('reads the mapping at each call, so it reads with the simple offset until there is one', async () => {
    current = undefined;
    const part = await libraryAnime('104578', mapping, titles);
    expect(mapped.matchRelease(mapped.parser.parse(name), part)).toMatchObject({ matches: false });
    current = mapping;
    expect(mapped.matchRelease(mapped.parser.parse(name), part)).toMatchObject({ matches: true });
  });

  it('names an episode placed by the simple offset as before', async () => {
    const part = await libraryAnime('104578', undefined, titles);
    const release = mapped.parser.parse('[Group] Shingeki no Kyojin - 50 (1080p) [WEB]');
    expect(
      mapped.buildPath({
        item: part,
        release,
        file: { path: 'a.mkv', sizeBytes: 1 },
        episodes: part.episodes.slice(0, 1),
      }),
    ).toBe('Attack on Titan/Season 4/Attack on Titan - S04E01 - 050 - WEBDL-1080p.mkv');
  });
});
