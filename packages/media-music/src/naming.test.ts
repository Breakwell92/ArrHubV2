import { musicReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { buildMusicPath, safeName } from './naming.js';
import { albumItem } from './testing/music.js';

const release = musicReleaseParser.parse('Some Artist - Some Album (2019) [FLAC]');

describe('buildMusicPath', () => {
  it('names a track Artist/Album (Year)/NN - Title.ext', () => {
    const { item, facts } = albumItem(
      { title: 'Glass Harbour', year: 2019 },
      [['Low Tide', 'Lanterns']],
      'Paper Lanterns',
    );
    expect(
      buildMusicPath(
        {
          item,
          release,
          file: { path: 'x/02 lanterns.FLAC', sizeBytes: 1 },
          episodes: item.episodes.slice(1, 2),
        },
        facts,
      ),
    ).toBe('Paper Lanterns/Glass Harbour (2019)/02 - Lanterns.flac');
  });

  it('puts the disc first on an album of several discs', () => {
    const { item, facts } = albumItem(
      { title: 'Long Way Home' },
      [['Morning'], ['Evening: Part 1']],
      'AC/DC Tribute',
    );
    expect(
      buildMusicPath(
        {
          item,
          release,
          file: { path: 'a.mp3', sizeBytes: 1 },
          episodes: item.episodes.slice(1, 2),
        },
        facts,
      ),
    ).toBe('AC+DC Tribute/Long Way Home/2-01 - Evening - Part 1.mp3');
  });

  it("keeps a file's own name when it is no track, and the release's artist without one", () => {
    const { item } = albumItem({ title: 'Glass Harbour', year: 2019 }, [['Low Tide']]);
    expect(
      buildMusicPath(
        { item, release, file: { path: 'x/99 Bonus?.flac', sizeBytes: 1 }, episodes: [] },
        undefined,
      ),
    ).toBe('Some Artist/Glass Harbour (2019)/99 Bonus.flac');
  });
});

describe('safeName', () => {
  it('is safe on Windows and Linux', () => {
    expect(safeName('CON')).toBe('CON_');
    expect(safeName(' ...Dots... ')).toBe('Dots');
    expect(safeName('What? <Why>|"')).toBe('What Why');
    expect(new TextEncoder().encode(safeName('é'.repeat(300), '.flac')).length).toBeLessThanOrEqual(
      250,
    );
  });
});
