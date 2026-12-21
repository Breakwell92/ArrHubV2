import { describe, expect, it } from 'vitest';
import { readTracks } from './tracks.js';

describe('readTracks', () => {
  it('reads labelled lines, with markdown around them', () => {
    const tracks = readTracks(
      ['**Audio:** Japanese 2.0, English 5.1', '* Subtitles: English (Full + Signs)'].join('\n'),
    );
    expect(tracks).toEqual({
      audio: ['ja', 'en'],
      subtitles: ['en'],
      audioSource: 'audio_label',
      evidence: ['Audio: Japanese 2.0, English 5.1', 'Subtitles: English (Full + Signs)'],
    });
  });

  it('reads numbered audio lines and markdown tables', () => {
    const tracks = readTracks(
      ['Audio #1: Japanese', 'Audio 2 - English', '| Subs | English, Spanish |'].join('\n'),
    );
    expect(tracks).toMatchObject({ audio: ['ja', 'en'], subtitles: ['en', 'es'] });
  });

  it('reads a MediaInfo dump by section', () => {
    const text = [
      'Video',
      'Language : Korean',
      '',
      'Audio #1',
      'Format : AAC',
      'Language : Japanese',
      '',
      'Audio #2',
      'Language : English',
      '',
      'Text',
      'Title : English',
      'Language : English',
    ].join('\n');
    expect(readTracks(text)).toMatchObject({
      audio: ['ja', 'en'],
      subtitles: ['en'],
      audioSource: 'mediainfo',
    });
  });

  it('trusts MediaInfo over a loose language line', () => {
    const text = ['Language: English', '', 'Audio', 'Language : Japanese'].join('\n');
    expect(readTracks(text)).toMatchObject({ audio: ['ja'], audioSource: 'mediainfo' });
  });

  it('takes a language line as audio when nothing better is there', () => {
    expect(readTracks('Language: French')).toMatchObject({
      audio: ['fr'],
      audioSource: 'language_label',
    });
  });

  it('finds nothing in lines without languages', () => {
    expect(readTracks('Audio: AAC 2.0\nVideo: 1080p\nThe audio is great')).toEqual({
      audio: [],
      subtitles: [],
      evidence: [],
    });
  });
});
