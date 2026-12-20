import { QualityProfileSchema } from '@arrhub/contracts';
import type { QualityProfile, QualityProfileId } from '@arrhub/contracts';
import { eq, sql } from 'drizzle-orm';
import type { Context } from '../context.js';
import { qualityProfiles } from '../schema/quality.js';
import { applyPatch, fromRow, toRow } from './rows.js';
import type { Patch } from './rows.js';

export type NewQualityProfile = Omit<QualityProfile, 'id' | 'createdAt' | 'updatedAt'>;

export class QualityProfileRepository {
  constructor(private readonly context: Context) {}

  create(input: NewQualityProfile): QualityProfile {
    const now = this.context.now();
    const profile = QualityProfileSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: now,
      updatedAt: now,
    });
    this.context.db.insert(qualityProfiles).values(toRow(qualityProfiles, profile)).run();
    return profile;
  }

  get(id: QualityProfileId): QualityProfile | undefined {
    const row = this.context.db
      .select()
      .from(qualityProfiles)
      .where(eq(qualityProfiles.id, id))
      .get();
    return row && fromRow(QualityProfileSchema, row);
  }

  list(): QualityProfile[] {
    return this.context.db
      .select()
      .from(qualityProfiles)
      .orderBy(sql`name collate nocase`)
      .all()
      .map((row) => fromRow(QualityProfileSchema, row));
  }

  update(id: QualityProfileId, patch: Patch<NewQualityProfile>): QualityProfile | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const next = QualityProfileSchema.parse({
      ...applyPatch(current, patch),
      updatedAt: this.context.now(),
    });
    this.context.db
      .update(qualityProfiles)
      .set(toRow(qualityProfiles, next))
      .where(eq(qualityProfiles.id, id))
      .run();
    return next;
  }

  /** Throws while a title still uses the profile. */
  delete(id: QualityProfileId): boolean {
    return (
      this.context.db.delete(qualityProfiles).where(eq(qualityProfiles.id, id)).run().changes > 0
    );
  }
}
