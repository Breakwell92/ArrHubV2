import { z } from 'zod';

export const TitleIdSchema = z.uuid().brand('TitleId');
export type TitleId = z.infer<typeof TitleIdSchema>;

export const SeasonIdSchema = z.uuid().brand('SeasonId');
export type SeasonId = z.infer<typeof SeasonIdSchema>;

export const EpisodeIdSchema = z.uuid().brand('EpisodeId');
export type EpisodeId = z.infer<typeof EpisodeIdSchema>;

export const ReleaseIdSchema = z.uuid().brand('ReleaseId');
export type ReleaseId = z.infer<typeof ReleaseIdSchema>;

export const ShortlistIdSchema = z.uuid().brand('ShortlistId');
export type ShortlistId = z.infer<typeof ShortlistIdSchema>;

export const ReleasePickIdSchema = z.uuid().brand('ReleasePickId');
export type ReleasePickId = z.infer<typeof ReleasePickIdSchema>;

export const GrabIdSchema = z.uuid().brand('GrabId');
export type GrabId = z.infer<typeof GrabIdSchema>;

export const DownloadItemIdSchema = z.uuid().brand('DownloadItemId');
export type DownloadItemId = z.infer<typeof DownloadItemIdSchema>;

export const ImportResultIdSchema = z.uuid().brand('ImportResultId');
export type ImportResultId = z.infer<typeof ImportResultIdSchema>;

export const BlocklistEntryIdSchema = z.uuid().brand('BlocklistEntryId');
export type BlocklistEntryId = z.infer<typeof BlocklistEntryIdSchema>;

export const AttentionItemIdSchema = z.uuid().brand('AttentionItemId');
export type AttentionItemId = z.infer<typeof AttentionItemIdSchema>;

export const MemberIdSchema = z.uuid().brand('MemberId');
export type MemberId = z.infer<typeof MemberIdSchema>;

export const TitleRequestIdSchema = z.uuid().brand('TitleRequestId');
export type TitleRequestId = z.infer<typeof TitleRequestIdSchema>;

export const DeviceIdSchema = z.uuid().brand('DeviceId');
export type DeviceId = z.infer<typeof DeviceIdSchema>;

export const DeviceTokenIdSchema = z.uuid().brand('DeviceTokenId');
export type DeviceTokenId = z.infer<typeof DeviceTokenIdSchema>;

export const QualityProfileIdSchema = z.uuid().brand('QualityProfileId');
export type QualityProfileId = z.infer<typeof QualityProfileIdSchema>;

export const IndexerIdSchema = z.uuid().brand('IndexerId');
export type IndexerId = z.infer<typeof IndexerIdSchema>;

export const MediaFileIdSchema = z.uuid().brand('MediaFileId');
export type MediaFileId = z.infer<typeof MediaFileIdSchema>;

export const HistoryEventIdSchema = z.uuid().brand('HistoryEventId');
export type HistoryEventId = z.infer<typeof HistoryEventIdSchema>;
