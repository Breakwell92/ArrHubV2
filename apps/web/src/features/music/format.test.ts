import { describe, expect, it } from 'vitest';
import {
  artistFacts,
  countOf,
  encodingOf,
  formatLength,
  formatRunningTime,
  initialsOf,
} from './format';

describe('encodingOf', () => {
  it('puts the format first, then the bitrate or preset, then the resolution', () => {
    expect(encodingOf({ discography: false, format: 'mp3', bitrateKbps: 320 })).toBe(
      'MP3 · 320 kbps',
    );
    expect(encodingOf({ discography: false, format: 'mp3', vbr: 'V0', bitrateKbps: 245 })).toBe(
      'MP3 · V0',
    );
    expect(encodingOf({ discography: false, format: 'mp3', vbr: 'other' })).toBe('MP3 · VBR');
    expect(
      encodingOf({ discography: false, format: 'flac', bitDepth: 24, sampleRateKhz: 96 }),
    ).toBe('FLAC · 24-bit/96 kHz');
    expect(encodingOf({ discography: false, format: 'flac' })).toBe('FLAC');
  });

  it('says nothing without a format', () => {
    expect(encodingOf(undefined)).toBeUndefined();
    expect(encodingOf({ discography: true, bitrateKbps: 320 })).toBeUndefined();
  });
});

describe('lengths', () => {
  it('writes a track as minutes and seconds, and hours past an hour', () => {
    expect(formatLength(187)).toBe('3:07');
    expect(formatLength(59)).toBe('0:59');
    expect(formatLength(3764)).toBe('1:02:44');
  });

  it('rounds an album to whole minutes, at least one', () => {
    expect(formatRunningTime(2530)).toBe('42 min');
    expect(formatRunningTime(10)).toBe('1 min');
  });
});

describe('artists', () => {
  it('lists what is known of an artist', () => {
    expect(artistFacts({ type: 'Group', country: 'GB', beginYear: 2009 })).toBe(
      'Group · GB · 2009–',
    );
    expect(artistFacts({ beginYear: 1991, endYear: 2004 })).toBe('1991–2004');
    expect(artistFacts({})).toBe('');
  });

  it('takes two initials, skipping a leading The', () => {
    expect(initialsOf('The Paper Lanterns')).toBe('PL');
    expect(initialsOf('Mira Okafor')).toBe('MO');
    expect(initialsOf('björk')).toBe('B');
    expect(initialsOf('Simon & Garfunkel')).toBe('SG');
  });

  it('counts with the right noun', () => {
    expect(countOf(1, 'album')).toBe('1 album');
    expect(countOf(3, 'album')).toBe('3 albums');
  });
});
