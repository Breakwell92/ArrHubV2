import type { TorrentFile } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { decideFiles } from './policy.js';

const files = (...paths: string[]): TorrentFile[] =>
  paths.map((path, index) => ({ path, index, sizeBytes: 1, wanted: true }));
const skipped = (...args: Parameters<typeof decideFiles>) => {
  const decision = decideFiles(...args);
  return decision.action === 'download' ? decision.skip.map(({ path }) => path) : decision;
};

describe('decideFiles', () => {
  it('keeps video, audio, subtitles, pictures and text, and skips the rest', () => {
    const release = files(
      'Film/Film.MKV',
      'Film/Audio/English.mka',
      'Film/Subs/English.srt',
      'Film/poster.jpg',
      'Film/film.nfo',
      'Film/DO_NOT_MIRROR.exe',
      'Film/Codec.zip',
      'Film/README',
    );
    const unwanted = ['Film/DO_NOT_MIRROR.exe', 'Film/Codec.zip', 'Film/README'];
    for (const type of ['film', 'series', 'anime'] as const) {
      expect(skipped(release, type)).toEqual(unwanted);
    }
  });

  it.each([
    [['Show - 10.mkv.exe'], 'It has no video files, only .exe'],
    [['Show - 10.mkv      .exe '], 'It has no video files, only .exe'],
    [['Show/ep.scr', 'Show/readme.txt'], 'It has no video files, only .scr'],
    [
      ['Film/a.r00', 'Film/a.rar', 'Film/Sample/a.mkv', 'Film/a.nfo'],
      'It has no video files, only .r00 and .rar',
    ],
    [['Film/film-sample.mkv', 'Film/film.zip'], 'It has no video files, only .zip'],
    [['readme.txt'], 'It has no video files, only .txt'],
    [['Film'], 'It has no video files, only files without a type'],
  ])('refuses %j', (paths, reason) => {
    expect(decideFiles(files(...paths), 'anime')).toEqual({ action: 'refuse', reason });
  });

  it('does not take a film with "sample" in its title for a sample', () => {
    expect(skipped(files('Free.Sample.2012.1080p.mkv'), 'film')).toEqual([]);
  });

  it('wants audio for music', () => {
    expect(skipped(files('A/01.flac', 'A/cover.jpg', 'A/A.cue', 'A/setup.exe'), 'music')).toEqual([
      'A/setup.exe',
    ]);
    expect(decideFiles(files('A/video.mkv', 'A/x.msi'), 'music')).toMatchObject({
      action: 'refuse',
    });
  });

  it('leaves games for computers alone', () => {
    const game = files('G/setup.exe', 'G/fg-01.bin', 'G/run.bat');
    expect(skipped(game, 'game', 'windows')).toEqual([]);
    expect(skipped(game, 'game')).toEqual([]);
  });

  it('keeps programs out of games for other platforms, and refuses one that is only a program', () => {
    expect(skipped(files('G/game.apk', 'G/main.obb', 'G/install.exe'), 'game', 'android')).toEqual([
      'G/install.exe',
    ]);
    expect(skipped(files('G/game.nsp', 'G/game.rar'), 'game', 'switch')).toEqual([]);
    expect(decideFiles(files('G/game.exe', 'G/readme.txt'), 'game', 'switch')).toEqual({
      action: 'refuse',
      reason: 'It has no game files, only .exe',
    });
  });
});
