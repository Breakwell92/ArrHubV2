import { describe, expect, it } from 'vitest';
import { HistoryEventSchema, HistoryEventTypeSchema, MediaFileSchema } from './library.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

describe('MediaFileSchema', () => {
  const film = {
    id: uuid,
    titleId: uuid,
    episodeIds: [],
    path: '/media/films/Arrival (2016)/Arrival (2016).mkv',
    sizeBytes: 8_000_000_000,
    addedAt: now,
  };

  it('accepts a film and a double episode', () => {
    expect(MediaFileSchema.safeParse(film).success).toBe(true);
    const other = '223e4567-e89b-12d3-a456-426614174000';
    expect(MediaFileSchema.safeParse({ ...film, episodeIds: [uuid, other] }).success).toBe(true);
  });
  it('rejects an empty path, a negative size and a bad episode id', () => {
    expect(MediaFileSchema.safeParse({ ...film, path: '' }).success).toBe(false);
    expect(MediaFileSchema.safeParse({ ...film, sizeBytes: -1 }).success).toBe(false);
    expect(MediaFileSchema.safeParse({ ...film, episodeIds: ['1'] }).success).toBe(false);
  });
});

describe('HistoryEventSchema', () => {
  const event = { id: uuid, type: 'imported', titleId: uuid, message: 'Imported', createdAt: now };

  it('accepts an event and rejects an unknown type or empty message', () => {
    expect(HistoryEventSchema.safeParse(event).success).toBe(true);
    expect(HistoryEventSchema.safeParse({ ...event, message: '' }).success).toBe(false);
    expect(HistoryEventTypeSchema.safeParse('watched').success).toBe(false);
  });
});
