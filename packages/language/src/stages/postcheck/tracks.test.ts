import type { LanguageCode, MediaInfo } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { partialConfidence, readTracks, speechConfidence, taggedConfidence } from './tracks.js';

const code = (value: string) => value as LanguageCode;

const info = (audio: (string | undefined)[], subtitles: string[] = []): MediaInfo => ({
  container: 'mkv',
  durationSeconds: 1440,
  audio: audio.map((language, index) => ({
    index: index + 1,
    codec: 'aac',
    channels: 2,
    ...(language && { language: code(language) }),
  })),
  subtitles: subtitles.map((language, index) => ({
    index: audio.length + index + 1,
    codec: 'ass',
    language: code(language),
  })),
});

describe('readTracks', () => {
  it('reads tagged audio and subtitles with high confidence', () => {
    expect(readTracks([{ path: '/d/Show/01.mkv', info: info(['ja', 'en'], ['en']) }])).toEqual({
      audio: ['ja', 'en'],
      subtitles: ['en'],
      confidence: taggedConfidence,
      reasons: ['the audio tracks of the downloaded file are tagged'],
      evidence: ['01.mkv: audio ja, en; subtitles en'],
    });
  });

  it('says nothing when no audio language is known', () => {
    expect(readTracks([{ path: 'a.mkv', info: info([undefined]) }])).toBeUndefined();
  });

  it('lowers the confidence when some audio has no tag', () => {
    const reading = readTracks([{ path: 'a.mkv', info: info(['ja', undefined]) }]);
    expect(reading).toMatchObject({ audio: ['ja'], confidence: partialConfidence });
    expect(reading?.reasons).toContain('1 audio track has no language');
  });

  it('uses what the speech model heard, by position, in every file', () => {
    const reading = readTracks(
      [
        { path: '01.mkv', info: info([undefined]) },
        { path: '02.mkv', info: info([undefined]) },
      ],
      { identified: new Map([[0, code('en')]]) },
    );
    expect(reading).toMatchObject({ audio: ['en'], confidence: speechConfidence });
    expect(reading?.evidence).toEqual([
      '01.mkv: audio en (speech); subtitles none',
      '02.mkv: audio en (speech); subtitles none',
    ]);
  });

  it('keeps what every file has, ignoring regions', () => {
    const reading = readTracks([
      { path: '01.mkv', info: info(['ja', 'en-US'], ['en']) },
      { path: '02.mkv', info: info(['en', 'ja'], ['en', 'de']) },
    ]);
    expect(reading).toMatchObject({
      audio: ['ja', 'en-US'],
      subtitles: ['en'],
      confidence: taggedConfidence,
    });
  });

  it('is unsure when the files share no audio language', () => {
    const reading = readTracks([
      { path: '01.mkv', info: info(['en']) },
      { path: '02.mkv', info: info(['ja']) },
    ]);
    expect(reading).toMatchObject({ audio: ['en', 'ja'], confidence: partialConfidence });
  });

  it('is unsure when some files could not be read', () => {
    const reading = readTracks([{ path: '01.mkv', info: info(['en']) }], { unreadable: 1 });
    expect(reading?.confidence).toBe(partialConfidence);
    expect(reading?.reasons).toContain('ffprobe could not read 1 of the files');
  });
});
