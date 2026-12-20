import { describe, expect, it } from 'vitest';
import {
  AttentionItemIdSchema,
  BlocklistEntryIdSchema,
  DeviceIdSchema,
  DeviceTokenIdSchema,
  DownloadItemIdSchema,
  EpisodeIdSchema,
  GrabIdSchema,
  ImportResultIdSchema,
  QualityProfileIdSchema,
  ReleaseIdSchema,
  ReleasePickIdSchema,
  SeasonIdSchema,
  ShortlistIdSchema,
  TitleIdSchema,
} from './ids.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';

const idSchemas: Array<[string, { safeParse: (value: unknown) => { success: boolean } }]> = [
  ['TitleId', TitleIdSchema],
  ['SeasonId', SeasonIdSchema],
  ['EpisodeId', EpisodeIdSchema],
  ['ReleaseId', ReleaseIdSchema],
  ['ShortlistId', ShortlistIdSchema],
  ['ReleasePickId', ReleasePickIdSchema],
  ['GrabId', GrabIdSchema],
  ['DownloadItemId', DownloadItemIdSchema],
  ['ImportResultId', ImportResultIdSchema],
  ['BlocklistEntryId', BlocklistEntryIdSchema],
  ['AttentionItemId', AttentionItemIdSchema],
  ['DeviceId', DeviceIdSchema],
  ['DeviceTokenId', DeviceTokenIdSchema],
  ['QualityProfileId', QualityProfileIdSchema],
];

describe('id schemas', () => {
  it.each(idSchemas)('%s accepts a uuid', (_name, schema) => {
    expect(schema.safeParse(uuid).success).toBe(true);
  });
  it.each(idSchemas)('%s rejects non-uuid values', (_name, schema) => {
    expect(schema.safeParse('not-a-uuid').success).toBe(false);
    expect(schema.safeParse(42).success).toBe(false);
  });
  it('brands ids so a title id is not assignable as a release id', () => {
    const titleId = TitleIdSchema.parse(uuid);
    // @ts-expect-error ReleaseId is a distinct brand from TitleId
    const releaseId: ReturnType<typeof ReleaseIdSchema.parse> = titleId;
    expect(releaseId).toBe(uuid);
  });
});
