import { expect, it } from 'vitest';
import type { LanguageCode } from '@arrhub/contracts';
import { audioLabel, canSwitchAudio, selectAudio, subtitleLabel } from './tracks';

const en = 'en' as LanguageCode;

it('names tracks by language, channels and codec', () => {
  expect(audioLabel({ index: 1, codec: 'eac3', channels: 6, language: en }, 0)).toBe(
    'English · 5.1 Dolby Digital Plus',
  );
  expect(audioLabel({ index: 2, codec: 'aac', channels: 2, title: 'Commentary' }, 1)).toBe(
    'Track 2 · Stereo AAC · Commentary',
  );
  expect(subtitleLabel({ index: 3, codec: 'subrip', language: en, title: 'Forced' }, 0)).toBe(
    'English · SRT · Forced',
  );
});

it('switches audio only where the browser lists the tracks', () => {
  const video = document.createElement('video');
  expect(canSwitchAudio(video, 2)).toBe(false);
  expect(selectAudio(video, 1)).toBe(false);

  const tracks = [{ enabled: true }, { enabled: false }];
  Object.defineProperty(video, 'audioTracks', { value: Object.assign(tracks, {}) });
  expect(canSwitchAudio(video, 2)).toBe(true);
  expect(canSwitchAudio(video, 3)).toBe(false);
  expect(selectAudio(video, 1)).toBe(true);
  expect(tracks.map(({ enabled }) => enabled)).toEqual([false, true]);
});
