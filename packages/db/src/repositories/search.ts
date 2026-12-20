import { ReleasePickSchema, ShortlistSchema } from '@arrhub/contracts';
import type {
  PickedBy,
  ReleasePick,
  ReleasePickId,
  Shortlist,
  ShortlistId,
} from '@arrhub/contracts';
import { desc, eq, sql } from 'drizzle-orm';
import type { Context } from '../context.js';
import { releasePicks, shortlists } from '../schema/search.js';
import { fromRow, toRow } from './rows.js';

export type NewShortlist = Omit<Shortlist, 'id' | 'createdAt'>;
export type NewReleasePick = Omit<ReleasePick, 'id' | 'createdAt'>;

export class ShortlistRepository {
  constructor(private readonly context: Context) {}

  create(input: NewShortlist): Shortlist {
    const shortlist = ShortlistSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: this.context.now(),
    });
    this.context.db.insert(shortlists).values(toRow(shortlists, shortlist)).run();
    return shortlist;
  }

  get(id: ShortlistId): Shortlist | undefined {
    const row = this.context.db.select().from(shortlists).where(eq(shortlists.id, id)).get();
    return row && fromRow(ShortlistSchema, row);
  }
}

/**
 * Which release was chosen, by whom and why. The user's picks are the manual pick feedback, and
 * their shortlist shows what was passed over.
 */
export class ReleasePickRepository {
  constructor(private readonly context: Context) {}

  create(input: NewReleasePick): ReleasePick {
    const pick = ReleasePickSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: this.context.now(),
    });
    this.context.db.insert(releasePicks).values(toRow(releasePicks, pick)).run();
    return pick;
  }

  get(id: ReleasePickId): ReleasePick | undefined {
    const row = this.context.db.select().from(releasePicks).where(eq(releasePicks.id, id)).get();
    return row && fromRow(ReleasePickSchema, row);
  }

  /** The latest picks, newest first. */
  listRecent(pickedBy: PickedBy, limit: number): ReleasePick[] {
    return this.context.db
      .select()
      .from(releasePicks)
      .where(eq(releasePicks.pickedBy, pickedBy))
      .orderBy(desc(releasePicks.createdAt), sql`rowid desc`)
      .limit(limit)
      .all()
      .map((row) => fromRow(ReleasePickSchema, row));
  }
}
