import { z } from 'zod';

export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
export type IsoDateTime = z.infer<typeof IsoDateTimeSchema>;

export const IsoDateSchema = z.iso.date();
export type IsoDate = z.infer<typeof IsoDateSchema>;

export const NonEmptyStringSchema = z.string().min(1);
export type NonEmptyString = z.infer<typeof NonEmptyStringSchema>;

// Web links only: these come from indexers and are shown as links, so no javascript: or data: URLs.
export const UrlSchema = z.url({ protocol: /^https?$/ });
export type Url = z.infer<typeof UrlSchema>;

export const HashSchema = z.string().regex(/^[0-9a-fA-F]{64}$/, 'expected a 64-character hex hash');
export type Hash = z.infer<typeof HashSchema>;

export const InfoHashSchema = z
  .string()
  .regex(/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/, 'expected a 40- or 64-character hex info hash');
export type InfoHash = z.infer<typeof InfoHashSchema>;

export const MagnetUriSchema = z.string().startsWith('magnet:?');
export type MagnetUri = z.infer<typeof MagnetUriSchema>;

export const ConfidenceSchema = z.number().min(0).max(1);
export type Confidence = z.infer<typeof ConfidenceSchema>;

export const UniqueStringsSchema = z.array(z.string().min(1)).superRefine((values, ctx) => {
  if (new Set(values).size !== values.length) {
    ctx.addIssue({ code: 'custom', message: 'values must be unique' });
  }
});
export type UniqueStrings = z.infer<typeof UniqueStringsSchema>;

export const FileHashSchema = z.string().min(1);
export type FileHash = z.infer<typeof FileHashSchema>;
