import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { createMusicModule } from './music-module.js';
import { albumItem } from './testing/music.js';

describe('createMusicModule', () => {
  const { item, facts } = albumItem(
    { title: 'Glass Harbour', year: 2019 },
    [['Low Tide']],
    'Paper Lanterns',
  );
  const read: string[] = [];
  const module = createMusicModule({
    metadata: new FakeMetadataProvider(),
    albums: {
      get: (id) => {
        read.push(id);
        return id === item.title.id ? facts : undefined;
      },
    },
  });

  it('reads the album facts at each call', () => {
    expect(module.id).toBe('music');
    expect(module.buildQueries(item, { kind: 'title' })[0]).toMatchObject({
      text: 'paper lanterns glass harbour',
    });
    const release = module.parser.parse('Paper Lanterns - Glass Harbour (2019) [FLAC]');
    expect(module.matchRelease(release, item).matches).toBe(true);
    const [file] = module.selectFiles([{ path: '01 - Low Tide.flac', sizeBytes: 5 }], item);
    if (file === undefined) throw new Error('expected a file');
    expect(file.episodes).toEqual(item.episodes);
    expect(module.buildPath({ ...file, item, release })).toBe(
      'Paper Lanterns/Glass Harbour (2019)/01 - Low Tide.flac',
    );
    expect(read).toHaveLength(4);
  });

  it('works without album facts', () => {
    const bare = createMusicModule({ metadata: new FakeMetadataProvider() });
    expect(bare.buildQueries(item, { kind: 'title' })).toHaveLength(1);
  });
});
