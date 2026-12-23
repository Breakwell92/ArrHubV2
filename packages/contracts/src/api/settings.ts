import { z } from 'zod';
import {
  DownloadClientSettingsSchema,
  IsoDateTimeSchema,
  MediaTypeSchema,
  NonEmptyStringSchema,
  QualityProfileIdSchema,
  UrlSchema,
} from '../domain/index.js';
import { CheckResultSchema, SecretSchema } from './common.js';
import { LibraryScanStatusSchema } from './language.js';
import { ServerAddressesSchema } from './members.js';
import { defineRoute } from './route.js';

/** `baseUrl` is absent until the download client is set up. */
export const DownloadClientConfigSchema = DownloadClientSettingsSchema.partial({
  baseUrl: true,
});
export type DownloadClientConfig = z.infer<typeof DownloadClientConfigSchema>;

export const UpdateDownloadClientSchema = DownloadClientConfigSchema.omit({ hasPassword: true })
  .extend({
    username: NonEmptyStringSchema.nullable(),
    password: SecretSchema.nullable(),
    vpnInterface: NonEmptyStringSchema.nullable(),
    categories: z.partialRecord(MediaTypeSchema, NonEmptyStringSchema.nullable()),
  })
  .partial();

export const downloadClientRoutes = {
  get: defineRoute({
    method: 'GET',
    path: '/api/download-client',
    summary: 'Get the download client settings',
    auth: 'device',
    responses: { 200: DownloadClientConfigSchema },
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/download-client',
    summary: 'Change the download client settings',
    auth: 'device',
    body: UpdateDownloadClientSchema,
    responses: { 200: DownloadClientConfigSchema },
  }),
  test: defineRoute({
    method: 'POST',
    path: '/api/download-client/test',
    summary: 'Test the connection and VPN with these changes, without saving them',
    auth: 'device',
    body: UpdateDownloadClientSchema,
    responses: { 200: CheckResultSchema },
  }),
};

export const SettingsSchema = z.strictObject({
  // The first folder for a media type is its default.
  mediaFolders: z.array(z.strictObject({ mediaType: MediaTypeSchema, path: NonEmptyStringSchema })),
  // For when the download client sees the same files under another path.
  pathMappings: z.array(
    z.strictObject({ downloadClientPath: NonEmptyStringSchema, serverPath: NonEmptyStringSchema }),
  ),
  defaultQualityProfiles: z.partialRecord(MediaTypeSchema, QualityProfileIdSchema),
  flareSolverrUrl: UrlSchema.optional(),
  // Stop seeding once either is reached. Absent means no limit.
  seedRatio: z.number().min(0).optional(),
  seedMinutes: z.number().int().min(0).optional(),
  // Warn when a media, download or data folder's disk has less free than this. Absent means 20 GB,
  // and 0 turns the warning off.
  diskSpaceWarningGb: z.number().min(0).optional(),
  // Where the app and invites find the server.
  addresses: ServerAddressesSchema.partial(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const UpdateSettingsSchema = SettingsSchema.extend({
  defaultQualityProfiles: z.partialRecord(MediaTypeSchema, QualityProfileIdSchema.nullable()),
  flareSolverrUrl: UrlSchema.nullable(),
  seedRatio: SettingsSchema.shape.seedRatio.nullable(),
  seedMinutes: SettingsSchema.shape.seedMinutes.nullable(),
  diskSpaceWarningGb: SettingsSchema.shape.diskSpaceWarningGb.nullable(),
  addresses: z
    .strictObject({
      lan: UrlSchema.nullable(),
      tailscale: UrlSchema.nullable(),
      family: UrlSchema.nullable(),
    })
    .partial(),
}).partial();

export const settingsRoutes = {
  get: defineRoute({
    method: 'GET',
    path: '/api/settings',
    summary: 'Get the general settings',
    auth: 'device',
    responses: { 200: SettingsSchema },
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/settings',
    summary: 'Change the general settings',
    auth: 'device',
    body: UpdateSettingsSchema,
    responses: { 200: SettingsSchema },
  }),
};

export const DiskSpaceSchema = z.strictObject({
  path: NonEmptyStringSchema,
  freeBytes: z.number().int().min(0),
  totalBytes: z.number().int().min(0),
  // Below the disk space warning in the settings. Absent when not checked.
  low: z.boolean().optional(),
});
export type DiskSpace = z.infer<typeof DiskSpaceSchema>;

export const SystemStatusSchema = z.strictObject({
  version: NonEmptyStringSchema,
  startedAt: IsoDateTimeSchema,
  // Absent until a download client is set up.
  downloadClient: CheckResultSchema.optional(),
  // Absent when no VPN interface is required.
  vpn: CheckResultSchema.optional(),
  // Whether the saved Tailscale address answers. Absent when there is none.
  tailscale: CheckResultSchema.optional(),
  ai: z.strictObject({
    inUse: z.enum(['local', 'frontier', 'none']),
    // Why, when it isn't the local model.
    message: NonEmptyStringSchema.optional(),
  }),
  disks: z.array(DiskSpaceSchema),
  // Whether ffmpeg and ffprobe run. Copies and probing need them.
  tools: z.strictObject({ ffmpeg: CheckResultSchema, ffprobe: CheckResultSchema }),
  // The language check of files already in the library. Absent on a server without it.
  libraryScan: LibraryScanStatusSchema.optional(),
});
export type SystemStatus = z.infer<typeof SystemStatusSchema>;

/** A published release of ArrHub. */
export const ServerReleaseSchema = z.strictObject({
  version: NonEmptyStringSchema,
  notesUrl: UrlSchema,
  publishedAt: IsoDateTimeSchema,
});
export type ServerRelease = z.infer<typeof ServerReleaseSchema>;

/** How far the last update started from the app got. `waiting` is asked for, but not begun. */
export const UpdateInstallSchema = z.strictObject({
  state: z.enum(['waiting', 'downloading', 'installing', 'done', 'failed']),
  // When it got there.
  at: IsoDateTimeSchema,
  // The version it installs. Absent until that is known.
  version: NonEmptyStringSchema.optional(),
  // Why it failed.
  message: NonEmptyStringSchema.optional(),
});
export type UpdateInstall = z.infer<typeof UpdateInstallSchema>;

export const ServerUpdateSchema = z.strictObject({
  // The version that is running.
  version: NonEmptyStringSchema,
  // The newest release, as of `checkedAt`. Absent until a check has found one.
  latest: ServerReleaseSchema.optional(),
  // Whether `latest` is newer than what is running.
  available: z.boolean(),
  checkedAt: IsoDateTimeSchema.optional(),
  // Why the last check failed. What an earlier one found is kept.
  checkError: NonEmptyStringSchema.optional(),
  // Whether this server can install a release when asked, and what to do if it can't.
  installer: CheckResultSchema,
  // Absent when none was ever started from the app.
  install: UpdateInstallSchema.optional(),
});
export type ServerUpdate = z.infer<typeof ServerUpdateSchema>;

export const systemRoutes = {
  health: defineRoute({
    method: 'GET',
    path: '/api/health',
    summary: 'Check that the server answers',
    auth: 'none',
    access: 'anyone',
    responses: { 200: z.strictObject({ status: z.literal('ok') }) },
  }),
  status: defineRoute({
    method: 'GET',
    path: '/api/system/status',
    summary: 'Get the state of the server and what it depends on',
    auth: 'device',
    responses: { 200: SystemStatusSchema },
  }),
  update: defineRoute({
    method: 'GET',
    path: '/api/system/update',
    summary: 'Get whether a newer release is out, and how an update is going',
    auth: 'device',
    responses: { 200: ServerUpdateSchema },
  }),
  checkUpdate: defineRoute({
    method: 'POST',
    path: '/api/system/update/check',
    summary: 'Look for a newer release now',
    auth: 'device',
    responses: { 200: ServerUpdateSchema },
  }),
  installUpdate: defineRoute({
    method: 'POST',
    path: '/api/system/update/install',
    summary: 'Install the latest release. The server restarts, so follow it with the update route',
    auth: 'device',
    responses: { 200: ServerUpdateSchema },
    errors: [409],
  }),
};
