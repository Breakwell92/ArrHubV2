import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { animeReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { createAnimeModule } from './anime-module.js';
import { animeItem, episode, episodes } from './testing/anime.js';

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
