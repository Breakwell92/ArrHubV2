import { z } from 'zod';
import { IsoDateTimeSchema, NonEmptyStringSchema } from '../domain/index.js';
import { SecretSchema } from './common.js';
import { defineRoute } from './route.js';

/** A backup's folder name, such as `arrhub-backup-20261221-072233-123`. Sorts by time. */
export const BackupNameSchema = z
  .string()
  .regex(/^arrhub-backup-\d{8}-\d{6}-\d{3}$/, 'use the name of a backup in the list');

/**
 * Scheduled backups. `folder` is an absolute path on the server. Backups older than the newest
 * `keep` are deleted, scheduled and manual alike.
 */
export const BackupSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  folder: NonEmptyStringSchema,
  intervalHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 30),
  keep: z.number().int().min(1).max(100),
});
export type BackupSettings = z.infer<typeof BackupSettingsSchema>;

/**
 * What a backup holds of the passwords and keys stored in the database and the config file:
 * `encrypted` with a passphrase, `left_out` because none was given, or `none` because there were none.
 */
export const BackupSecretsSchema = z.enum(['encrypted', 'left_out', 'none']);
export type BackupSecrets = z.infer<typeof BackupSecretsSchema>;

export const BackupInfoSchema = z.strictObject({
  name: BackupNameSchema,
  createdAt: IsoDateTimeSchema,
  /** The server version that made it. */
  serverVersion: NonEmptyStringSchema,
  /** The last database migration it has. */
  migration: NonEmptyStringSchema.optional(),
  trigger: z.enum(['manual', 'scheduled']),
  secrets: BackupSecretsSchema,
  hasConfig: z.boolean(),
  sizeBytes: z.number().int().min(0),
  /** Why this server can't restore it, such as a newer version. Absent when it can. */
  problem: NonEmptyStringSchema.optional(),
});
export type BackupInfo = z.infer<typeof BackupInfoSchema>;

export const BackupOverviewSchema = z.strictObject({
  settings: BackupSettingsSchema,
  /** A passphrase is held in memory for scheduled backups, until the server restarts. */
  hasSessionPassphrase: z.boolean(),
  /** A restore is waiting for the server to restart. */
  restorePending: z.boolean(),
  lastRun: z
    .strictObject({
      at: IsoDateTimeSchema,
      ok: z.boolean(),
      message: NonEmptyStringSchema.optional(),
    })
    .optional(),
  /** Newest first. */
  backups: z.array(BackupInfoSchema),
});
export type BackupOverview = z.infer<typeof BackupOverviewSchema>;

export const UpdateBackupSettingsSchema = BackupSettingsSchema.partial().extend({
  /**
   * Held in memory only, so scheduled backups encrypt secrets until the server restarts. Null
   * forgets it. Never stored or sent back.
   */
  passphrase: SecretSchema.nullable().optional(),
});

export const RestoreResultSchema = z.strictObject({
  /** The database is swapped when the server starts again. */
  restartNeeded: z.boolean(),
  secretsRestored: z.boolean(),
  /** What a restore without the passphrase left out, such as `Download client password`. */
  leftOut: z.array(NonEmptyStringSchema),
  message: NonEmptyStringSchema,
});
export type RestoreResult = z.infer<typeof RestoreResultSchema>;

const backupParams = z.strictObject({ name: BackupNameSchema });

export const backupRoutes = {
  get: defineRoute({
    method: 'GET',
    path: '/api/backups',
    summary: 'Get the backup settings and the backups in the folder',
    auth: 'device',
    responses: { 200: BackupOverviewSchema },
  }),
  updateSettings: defineRoute({
    method: 'PATCH',
    path: '/api/backups/settings',
    summary: 'Change the backup settings, or set the passphrase for this session',
    auth: 'device',
    body: UpdateBackupSettingsSchema,
    responses: { 200: BackupOverviewSchema },
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/backups',
    // Without a passphrase here or for the session, the secrets are left out.
    summary: 'Back up the database and config now',
    auth: 'device',
    body: z.strictObject({ passphrase: SecretSchema.optional() }),
    responses: { 201: BackupInfoSchema },
    // 409 while one is being made, and 422 when the folder can't be written.
    errors: [409, 422],
  }),
  restore: defineRoute({
    method: 'POST',
    path: '/api/backups/:name/restore',
    // Refused for a backup from a newer server. Without the passphrase, the secrets stay out.
    summary: 'Restore a backup, which finishes when the server restarts',
    auth: 'device',
    params: backupParams,
    body: z.strictObject({ passphrase: SecretSchema.optional() }),
    responses: { 200: RestoreResultSchema },
    errors: [404, 409, 422],
  }),
};
