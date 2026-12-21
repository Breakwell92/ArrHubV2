import type { MediaType, QualityProfileId, QualitySizeLimit } from '@arrhub/contracts';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';

export const qualityProfiles = sqliteTable('quality_profiles', {
  id: text('id').$type<QualityProfileId>().primaryKey().notNull(),
  name: text('name').notNull(),
  mediaType: text('media_type').$type<MediaType>(),
  allowedQualities: text('allowed_qualities', { mode: 'json' }).$type<string[]>().notNull(),
  preferredQualities: text('preferred_qualities', { mode: 'json' }).$type<string[]>(),
  sizeLimits: text('size_limits', { mode: 'json' }).$type<QualitySizeLimit[]>().notNull(),
  upgradeUntilQuality: text('upgrade_until_quality'),
  allowUpgrades: integer('allow_upgrades', { mode: 'boolean' }).notNull(),
  createdAt: dateTime('created_at').notNull(),
  updatedAt: dateTime('updated_at').notNull(),
});
