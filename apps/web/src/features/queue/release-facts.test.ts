import { expect, it } from 'vitest';
import { releaseFacts } from './release-facts';

it('reads the episode a release name states', () => {
  expect(releaseFacts('Severance.S02E04.1080p.WEB.H264-GRP').episode).toBe('S02E04');
  expect(releaseFacts('[Judas] Dandadan - S01E03 [1080p][Dual-Audio]').episode).toBe('S01E03');
  expect(releaseFacts('Show.S1E2E3.720p.HDTV').episode).toBe('S01E02–E03');
  expect(releaseFacts('Show.S03.1080p.BluRay.x264-GRP').episode).toBe('S03');
  expect(releaseFacts('[FakeSubs] Frieren - 06 [Dual-Audio][1080p]').episode).toBe('Episode 6');
  expect(releaseFacts('Flow.2024.2160p.WEB-DL.DDP5.1.H.265-GRP').episode).toBeUndefined();
});

it('reads the source and resolution', () => {
  expect(releaseFacts('Severance.S02E04.1080p.WEB.H264-GRP').quality).toBe('WEB 1080p');
  expect(releaseFacts('Flow.2024.2160p.WEB-DL.DDP5.1.H.265-GRP').quality).toBe('WEB-DL 2160p');
  expect(releaseFacts('Flow.2024.1080p.BluRay.REMUX.AVC-GRP').quality).toBe('Remux 1080p');
  expect(releaseFacts('[Judas] Dandadan - S01E03 [1080p]').quality).toBe('1080p');
  expect(releaseFacts('Some.Release-GRP').quality).toBeUndefined();
});
