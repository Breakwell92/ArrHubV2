import { QualitySchema } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import { isQuality, qualities } from './qualities.js';

it('lists valid, unique qualities, worst to best', () => {
  for (const quality of qualities) expect(() => QualitySchema.parse(quality)).not.toThrow();
  expect(new Set(qualities.map(({ name }) => name)).size).toBe(qualities.length);
  const orders = qualities.map(({ order }) => order);
  expect(orders).toEqual([...orders].sort((a, b) => a - b));
});

it('ranks WEB-DL and WEBRip of one resolution alike, as Radarr does', () => {
  const order = (name: string) => qualities.find((quality) => quality.name === name)?.order;
  expect(order('WEBDL-1080p')).toBe(order('WEBRip-1080p'));
  expect(order('Bluray-1080p')).toBeGreaterThan(order('WEBDL-1080p') ?? Infinity);
});

it('knows the names the parser gives', () => {
  expect(isQuality('Remux-2160p')).toBe(true);
  expect(isQuality('Bluray-1080p Remux')).toBe(false);
  expect(isQuality('FLAC 24bit')).toBe(true);
});

it('lists music after video, marked as music', () => {
  const music = qualities.filter(({ mediaType }) => mediaType === 'music');
  expect(music.map(({ name }) => name)).toContain('MP3-320');
  const lastVideo = Math.max(
    ...qualities.filter(({ mediaType }) => mediaType === undefined).map(({ order }) => order),
  );
  expect(Math.min(...music.map(({ order }) => order))).toBeGreaterThan(lastVideo);
  expect(qualities.find(({ name }) => name === 'MP3-V0')).toMatchObject({ codec: 'mp3' });
});
