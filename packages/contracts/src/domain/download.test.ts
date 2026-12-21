import { describe, expect, it } from 'vitest';
import {
  BlocklistEntrySchema,
  BlocklistReasonSchema,
  DownloadItemSchema,
  DownloadItemStatusSchema,
  GrabSchema,
  GrabStatusSchema,
  ImportResultSchema,
  ImportStatusSchema,
  ImportedFileSchema,
} from './download.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';
const hash40 = 'a'.repeat(40);
const hash64 = 'b'.repeat(64);

const grab = {
  id: uuid,
  titleId: uuid,
  releaseId: uuid,
  torrentUrl: 'https://indexer.example/t/1.torrent',
  status: 'pending',
  createdAt: now,
  updatedAt: now,
};

const downloadItem = {
  id: uuid,
  grabId: uuid,
  titleId: uuid,
  releaseId: uuid,
  infoHash: hash40,
  torrentName: 'Show.S01E02.1080p',
  sizeBytes: 1000,
  downloadedBytes: 250,
  progress: 0.25,
  status: 'downloading',
  createdAt: now,
  updatedAt: now,
};

describe('GrabStatusSchema', () => {
  it('accepts pending, sent, failed and grabbed', () => {
    for (const value of ['pending', 'sent', 'failed', 'grabbed'] as const) {
      expect(GrabStatusSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects other statuses', () => {
    expect(GrabStatusSchema.safeParse('queued').success).toBe(false);
  });
});

describe('GrabSchema', () => {
  it('accepts a grab with only a torrent URL', () => {
    expect(GrabSchema.safeParse(grab).success).toBe(true);
  });
  it('accepts a grab with only a magnet URI', () => {
    expect(
      GrabSchema.safeParse({
        ...grab,
        torrentUrl: undefined,
        magnetUri: 'magnet:?xt=urn:btih:' + hash40,
      }).success,
    ).toBe(true);
  });
  it('rejects a grab with neither torrent URL nor magnet URI', () => {
    expect(GrabSchema.safeParse({ ...grab, torrentUrl: undefined }).success).toBe(false);
  });
  it('rejects malformed magnet URIs and bad info hashes', () => {
    expect(GrabSchema.safeParse({ ...grab, magnetUri: 'magnet:xt=urn:btih:abc' }).success).toBe(
      false,
    );
    expect(GrabSchema.safeParse({ ...grab, infoHash: 'a'.repeat(41) }).success).toBe(false);
    expect(GrabSchema.safeParse({ ...grab, infoHash: hash64 }).success).toBe(true);
  });
});

describe('DownloadItemStatusSchema', () => {
  it('accepts all statuses', () => {
    for (const value of [
      'queued',
      'downloading',
      'seeding',
      'paused',
      'stalled',
      'checking',
      'error',
      'complete',
      'imported',
    ] as const) {
      expect(DownloadItemStatusSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects unknown statuses', () => {
    expect(DownloadItemStatusSchema.safeParse('waiting').success).toBe(false);
  });
});

describe('DownloadItemSchema', () => {
  it('accepts a 40-character info hash', () => {
    expect(DownloadItemSchema.safeParse(downloadItem).success).toBe(true);
    expect(DownloadItemSchema.safeParse({ ...downloadItem, infoHash: hash64 }).success).toBe(true);
  });
  it('rejects downloadedBytes exceeding sizeBytes', () => {
    expect(DownloadItemSchema.safeParse({ ...downloadItem, downloadedBytes: 1001 }).success).toBe(
      false,
    );
    expect(DownloadItemSchema.safeParse({ ...downloadItem, downloadedBytes: 1000 }).success).toBe(
      true,
    );
  });
  it('rejects out-of-range progress and bad info hashes', () => {
    expect(DownloadItemSchema.safeParse({ ...downloadItem, progress: 1.1 }).success).toBe(false);
    expect(
      DownloadItemSchema.safeParse({ ...downloadItem, infoHash: 'a'.repeat(41) }).success,
    ).toBe(false);
  });
});

describe('ImportStatusSchema', () => {
  it('accepts imported, skipped, failed, duplicate and rejected', () => {
    for (const value of ['imported', 'skipped', 'failed', 'duplicate', 'rejected'] as const) {
      expect(ImportStatusSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects other statuses', () => {
    expect(ImportStatusSchema.safeParse('pending').success).toBe(false);
  });
});

describe('ImportedFileSchema', () => {
  it('accepts a file record', () => {
    expect(
      ImportedFileSchema.safeParse({
        sourcePath: '/downloads/file.mkv',
        destinationPath: '/library/file.mkv',
        sizeBytes: 100,
      }).success,
    ).toBe(true);
  });
  it('rejects empty paths', () => {
    expect(
      ImportedFileSchema.safeParse({
        sourcePath: '',
        destinationPath: '/library/file.mkv',
        sizeBytes: 100,
      }).success,
    ).toBe(false);
  });
});

describe('ImportResultSchema', () => {
  const base = {
    id: uuid,
    downloadItemId: uuid,
    titleId: uuid,
    createdAt: now,
  };
  const file = {
    sourcePath: '/downloads/file.mkv',
    destinationPath: '/library/file.mkv',
    sizeBytes: 100,
  };
  it('accepts an imported result with files', () => {
    expect(
      ImportResultSchema.safeParse({ ...base, status: 'imported', files: [file] }).success,
    ).toBe(true);
  });
  it('rejects an imported result without files and a failed result without an error', () => {
    expect(ImportResultSchema.safeParse({ ...base, status: 'imported', files: [] }).success).toBe(
      false,
    );
    expect(ImportResultSchema.safeParse({ ...base, status: 'failed', files: [] }).success).toBe(
      false,
    );
    expect(
      ImportResultSchema.safeParse({ ...base, status: 'failed', files: [], error: 'disk full' })
        .success,
    ).toBe(true);
  });
});

describe('BlocklistReasonSchema', () => {
  it('accepts all reasons', () => {
    for (const value of [
      'bad_language',
      'corrupt',
      'wrong_release',
      'duplicate',
      'no_seeds',
      'manual',
      'other',
    ] as const) {
      expect(BlocklistReasonSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects other reasons', () => {
    expect(BlocklistReasonSchema.safeParse('slow').success).toBe(false);
  });
});

describe('BlocklistEntrySchema', () => {
  it('accepts an entry', () => {
    expect(
      BlocklistEntrySchema.safeParse({
        id: uuid,
        releaseName: 'Show.S01E02',
        reason: 'bad_language',
        createdAt: now,
      }).success,
    ).toBe(true);
  });
  it('rejects missing names', () => {
    expect(
      BlocklistEntrySchema.safeParse({ id: uuid, reason: 'bad_language', createdAt: now }).success,
    ).toBe(false);
  });
});
