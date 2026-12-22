import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { seriesReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { createSeriesModule } from './series-module.js';
import { episode, seriesItem } from './testing/series.js';

describe('createSeriesModule', () => {
  const module = createSeriesModule({ metadata: new FakeMetadataProvider() });
  const item = seriesItem({ title: 'Show' }, [
    episode(1, 1, { title: 'Pilot', airDate: '2024-01-15' }),
  ]);

  it('is the series module, with the series parser', () => {
    expect(module.id).toBe('series');
    expect(module.parser).toBe(seriesReleaseParser);
    expect(module.buildQueries(item, { kind: 'title' })).toHaveLength(1);
    expect(
      module.matchRelease(seriesReleaseParser.parse('Show.S01E01.720p.HDTV-GRP'), item),
    ).toMatchObject({
      matches: true,
    });
    expect(module.selectFiles([{ path: 'Show.S01E01.mkv', sizeBytes: 1 }], item)).toHaveLength(1);
  });

  it('names the series folder alone, as the path starts', () => {
    const request = {
      item,
      release: seriesReleaseParser.parse('Show.S01E01.720p.HDTV-GRP'),
      file: { path: 'x.mkv', sizeBytes: 1 },
      episodes: item.episodes.slice(0, 1),
    };
    expect(module.buildFolder?.(request)).toBe('Show');
    expect(module.buildPath(request).startsWith('Show/')).toBe(true);
  });

  it('names a daily release by its air date', () => {
    const [pilot] = item.episodes;
    const name = (release: string) =>
      module.buildPath({
        item,
        release: seriesReleaseParser.parse(release),
        file: { path: 'x.mkv', sizeBytes: 1 },
        episodes: pilot ? [pilot] : [],
      });
    expect(name('Show.S01E01.720p.HDTV-GRP')).toBe(
      'Show/Season 1/Show - S01E01 - Pilot HDTV-720p.mkv',
    );
    expect(name('Show.2024.01.15.720p.HDTV-GRP')).toBe(
      'Show/Season 1/Show - 2024-01-15 - Pilot HDTV-720p.mkv',
    );
  });
});
