import { describe, expect, it } from 'vitest';
import { isLossless, musicQualities, musicQualityOf } from './quality.js';

describe('musicQualities', () => {
  it('ranks by format and bitrate, worst first', () => {
    const order = (name: string) => musicQualities.find((quality) => quality.name === name)?.order;
    const ranked = ['MP3-128', 'MP3-192', 'MP3-V2', 'MP3-256', 'MP3-V0', 'MP3-320', 'FLAC'];
    const orders = ranked.map(order);
    expect(orders).toEqual([...orders].sort((a = 0, b = 0) => a - b));
    expect(new Set(orders).size).toBe(ranked.length);
    expect(order('FLAC 24bit')).toBeGreaterThan(order('FLAC') ?? Infinity);
    expect(order('AAC-256')).toBe(order('MP3-256'));
  });

  it('has each name once, and marks the lossless ones', () => {
    const names = musicQualities.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
    expect(musicQualities.filter(({ lossless }) => lossless).map(({ name }) => name)).toEqual([
      'FLAC',
      'ALAC',
      'APE',
      'WavPack',
      'WAV',
      'FLAC 24bit',
      'ALAC 24bit',
      'DSD',
    ]);
  });
});

describe('musicQualityOf', () => {
  it.each([
    [{ format: 'mp3', bitrateKbps: 320 }, 'MP3-320'],
    [{ format: 'mp3', bitrateKbps: 256 }, 'MP3-256'],
    [{ format: 'mp3', bitrateKbps: 224 }, 'MP3-256'],
    [{ format: 'mp3', bitrateKbps: 192 }, 'MP3-192'],
    [{ format: 'mp3', bitrateKbps: 96 }, 'MP3-128'],
    [{ format: 'mp3', vbr: 'V0' }, 'MP3-V0'],
    [{ format: 'mp3', vbr: 'V1' }, 'MP3-V2'],
    [{ format: 'mp3', vbr: 'other' }, 'MP3'],
    [{ format: 'aac', bitrateKbps: 320 }, 'AAC-320'],
    [{ format: 'flac', bitDepth: 16 }, 'FLAC'],
    [{ format: 'flac', bitDepth: 24 }, 'FLAC 24bit'],
    [{ format: 'alac', bitDepth: 24 }, 'ALAC 24bit'],
    [{ format: 'wavpack' }, 'WavPack'],
    [{ format: 'wma' }, 'WMA'],
    [{}, undefined],
  ] as const)('%j is %s', (music, quality) => {
    expect(musicQualityOf(music)).toBe(quality);
    if (quality !== undefined) {
      expect(musicQualities.some(({ name }) => name === quality)).toBe(true);
    }
  });

  it('knows the lossless formats', () => {
    expect(isLossless('flac')).toBe(true);
    expect(isLossless('mp3')).toBe(false);
  });
});
