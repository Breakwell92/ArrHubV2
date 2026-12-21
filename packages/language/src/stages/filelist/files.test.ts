import { describe, expect, it } from 'vitest';
import { fileConfidence, readFiles } from './files.js';

const list = (...paths: string[]) => paths.map((path) => ({ path, sizeBytes: 1 }));
const episodes = (count: number, name: (episode: string) => string) =>
  Array.from({ length: count }, (_, index) => name(String(index + 1).padStart(2, '0')));

describe('readFiles', () => {
  it('reads separate English audio tracks', () => {
    const reading = readFiles(
      list(
        ...episodes(12, (e) => `Show/Show - ${e}.mkv`),
        ...episodes(12, (e) => `Show/Audio/English/Show - ${e}.mka`),
      ),
      12,
    );
    expect(reading).toMatchObject({ audio: ['en'], confidence: fileConfidence.audioFile });
    expect(reading?.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('reads the language from an audio file name, for each extension', () => {
    for (const extension of ['mka', 'ac3', 'eac3', 'aac', 'flac']) {
      const reading = readFiles(list('Film.mkv', `Film.eng.${extension}`));
      expect(reading?.audio).toEqual(['en']);
    }
    expect(readFiles(list('Film.mkv', 'Film.English.ac3'))?.audio).toEqual(['en']);
  });

  it('ignores audio files that name no language', () => {
    expect(readFiles(list('Film.mkv', 'Film.commentary.aac'))).toBeUndefined();
  });

  it('marks tracks for fewer episodes than expected as partial', () => {
    const reading = readFiles(
      list(...episodes(12, (e) => `Show - ${e}.mkv`), 'Show - 01.eng.mka', 'Show - 02.eng.mka'),
      12,
    );
    expect(reading).toMatchObject({ audio: ['en'], confidence: fileConfidence.partial });
    expect(reading?.reasons[0]).toContain('2 of 12 episodes');
  });

  it('reads an "Eng Dub" folder as English, above the threshold', () => {
    const reading = readFiles(
      list(
        ...episodes(3, (e) => `Show/Eng Dub/${e}.mkv`),
        ...episodes(3, (e) => `Show/Sub/${e}.mkv`),
      ),
      3,
    );
    expect(reading).toMatchObject({ audio: ['en'], confidence: fileConfidence.namedDubFolder });
    expect(reading?.reasons).toContain('6 videos for 3 episodes, perhaps two versions of each');
  });

  it('reads a plain "Dub" folder as English, below the threshold', () => {
    const reading = readFiles(list('[Dub]/01.mkv', 'Subbed/01.mkv'));
    expect(reading).toMatchObject({ audio: ['en'], confidence: fileConfidence.dubFolder });
    expect(reading?.confidence).toBeLessThan(0.8);
  });

  it('reads the language a dub folder names', () => {
    expect(readFiles(list('Russian Dub/01.mkv'))?.audio).toEqual(['ru']);
  });

  it('does not take "Sub" or "Dublin" for a dub folder', () => {
    expect(readFiles(list('Subs/01.mkv', 'Dubliners/02.mkv'))).toBeUndefined();
  });

  it('reads dual audio in a file name', () => {
    expect(readFiles(list('Show - 01 [Dual Audio][Eng-Jpn].mkv'))).toMatchObject({
      audio: ['en', 'ja'],
      confidence: fileConfidence.dualAudioNamed,
    });
    expect(readFiles(list('Show - 01 [Dual-Audio].mkv'))).toMatchObject({
      audio: ['en'],
      confidence: fileConfidence.dualAudio,
    });
  });

  it('gives subtitles only no audio opinion', () => {
    const reading = readFiles(list('Show - 01.mkv', 'Show - 01.eng.ass', 'Subs/English/02.srt'));
    expect(reading).toEqual({
      audio: [],
      subtitles: ['en'],
      confidence: fileConfidence.subtitlesOnly,
      reasons: ['subtitle files only: en'],
      evidence: ['Show - 01.eng.ass', 'Subs/English/02.srt'],
    });
  });

  it('adds subtitles to an audio reading', () => {
    const reading = readFiles(list('Film.mkv', 'Film.eng.ac3', 'Film.spa.srt'));
    expect(reading).toMatchObject({ audio: ['en'], subtitles: ['es'] });
  });

  it('lowers the confidence when hints disagree', () => {
    const reading = readFiles(list('Dub/01.mkv', 'Show - 01.rus.mka'));
    expect(reading?.audio).toEqual(['ru']);
    expect(reading?.confidence).toBeCloseTo(fileConfidence.audioFile * 0.8);
    expect(reading?.reasons[1]).toContain('which disagrees');
  });

  it('says nothing about a plain list', () => {
    expect(
      readFiles(list('Film (2020)/Film.mkv', 'Film (2020)/Sample/sample.mkv')),
    ).toBeUndefined();
    expect(readFiles([])).toBeUndefined();
  });
});
