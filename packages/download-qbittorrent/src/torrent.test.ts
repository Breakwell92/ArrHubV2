import { describe, expect, it } from 'vitest';
import { toStatus, type Torrent } from './torrent.js';

const torrent: Torrent = {
  hash: 'a'.repeat(40),
  infohash_v1: 'a'.repeat(40),
  infohash_v2: '',
  name: 'Example',
  state: 'downloading',
  category: 'arrhub-film',
  tags: 'grab-1, other',
  size: 1000,
  completed: 250,
  progress: 0.25,
  dlspeed: 50,
  eta: 15,
  num_complete: 7,
  num_incomplete: 2,
  save_path: '/downloads',
  content_path: '/downloads/Example',
  inactive_seeding_time_limit: -2,
};

describe('toStatus', () => {
  it('reads a torrent that is downloading', () => {
    expect(toStatus(torrent)).toEqual({
      infoHash: 'a'.repeat(40),
      torrentName: 'Example',
      status: 'downloading',
      category: 'arrhub-film',
      tags: ['grab-1', 'other'],
      sizeBytes: 1000,
      downloadedBytes: 250,
      progress: 0.25,
      downloadBytesPerSecond: 50,
      etaSeconds: 15,
      seeders: 7,
      leechers: 2,
      savePath: '/downloads',
      contentPath: '/downloads/Example',
    });
  });

  it.each([
    ['metaDL', 'downloading'],
    ['queuedDL', 'downloading'],
    ['stalledDL', 'stalled'],
    ['pausedDL', 'paused'],
    ['stoppedDL', 'paused'],
    ['stalledUP', 'seeding'],
    ['queuedUP', 'seeding'],
    ['pausedUP', 'complete'],
    ['stoppedUP', 'complete'],
    ['checkingResumeData', 'checking'],
    ['moving', 'checking'],
    ['missingFiles', 'error'],
    ['error', 'error'],
    ['somethingNew', 'checking'],
  ])('maps %s to %s', (state, status) => {
    expect(toStatus({ ...torrent, state }).status).toBe(status);
  });

  it('leaves out what is not known yet', () => {
    const status = toStatus({
      ...torrent,
      state: 'metaDL',
      name: '',
      category: '',
      tags: '',
      size: -1,
      completed: 0,
      eta: 8_640_000,
      num_complete: -1,
      num_incomplete: -1,
      content_path: '',
    });
    expect(status).toEqual({
      infoHash: torrent.hash,
      torrentName: torrent.hash,
      status: 'downloading',
      tags: [],
      sizeBytes: 0,
      downloadedBytes: 0,
      progress: 0.25,
      downloadBytesPerSecond: 50,
      savePath: '/downloads',
    });
  });

  it('has no ETA once finished, and explains an error', () => {
    expect(toStatus({ ...torrent, state: 'uploading' })).not.toHaveProperty('etaSeconds');
    expect(toStatus({ ...torrent, state: 'missingFiles' }).error).toContain('missing');
  });
});
