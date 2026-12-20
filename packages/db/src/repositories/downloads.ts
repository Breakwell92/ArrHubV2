import { BlocklistEntrySchema, DownloadItemSchema, GrabSchema } from '@arrhub/contracts';
import type {
  BlocklistEntry,
  BlocklistEntryId,
  DownloadItem,
  DownloadItemId,
  DownloadItemStatus,
  Grab,
  GrabId,
  GrabStatus,
  IndexerId,
  InfoHash,
  TitleId,
} from '@arrhub/contracts';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Context } from '../context.js';
import { blocklist, downloadItems, grabs } from '../schema/downloads.js';
import { releases } from '../schema/releases.js';
import { applyPatch, columnsExcept, filters, fromRow, toRow } from './rows.js';
import type { Patch } from './rows.js';

export type NewGrab = Omit<Grab, 'id' | 'createdAt' | 'updatedAt'>;
export type NewDownloadItem = Omit<DownloadItem, 'id' | 'createdAt' | 'updatedAt'>;
export type NewBlocklistEntry = Omit<BlocklistEntry, 'id' | 'createdAt'>;

export class GrabRepository {
  constructor(private readonly context: Context) {}

  create(input: NewGrab): Grab {
    const now = this.context.now();
    const grab = GrabSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: now,
      updatedAt: now,
    });
    const row = this.context.db.insert(grabs).values(toRow(grabs, grab)).returning().get();
    return fromRow(GrabSchema, row);
  }

  get(id: GrabId): Grab | undefined {
    const row = this.context.db.select().from(grabs).where(eq(grabs.id, id)).get();
    return row && fromRow(GrabSchema, row);
  }

  /** Newest first. */
  list(filter: { titleId?: TitleId; status?: GrabStatus } = {}): Grab[] {
    return this.context.db
      .select()
      .from(grabs)
      .where(
        and(
          ...filters(
            filter.titleId !== undefined && eq(grabs.titleId, filter.titleId),
            filter.status !== undefined && eq(grabs.status, filter.status),
          ),
        ),
      )
      .orderBy(desc(grabs.createdAt), sql`rowid desc`)
      .all()
      .map((row) => fromRow(GrabSchema, row));
  }

  update(id: GrabId, patch: Patch<NewGrab>): Grab | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const next = GrabSchema.parse({
      ...applyPatch(current, patch),
      updatedAt: this.context.now(),
    });
    this.context.db.update(grabs).set(toRow(grabs, next)).where(eq(grabs.id, id)).run();
    return this.get(id);
  }
}

export class DownloadItemRepository {
  constructor(private readonly context: Context) {}

  create(input: NewDownloadItem): DownloadItem {
    const now = this.context.now();
    const item = DownloadItemSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: now,
      updatedAt: now,
    });
    const row = this.context.db
      .insert(downloadItems)
      .values(toRow(downloadItems, item))
      .returning()
      .get();
    return fromRow(DownloadItemSchema, row);
  }

  get(id: DownloadItemId): DownloadItem | undefined {
    return this.select(eq(downloadItems.id, id))[0];
  }

  /** Newest first. */
  list(
    filter: {
      statuses?: readonly DownloadItemStatus[];
      grabId?: GrabId;
      infoHash?: InfoHash;
    } = {},
  ): DownloadItem[] {
    return this.select(
      and(
        ...filters(
          filter.statuses !== undefined && inArray(downloadItems.status, [...filter.statuses]),
          filter.grabId !== undefined && eq(downloadItems.grabId, filter.grabId),
          filter.infoHash !== undefined && eq(downloadItems.infoHash, filter.infoHash),
        ),
      ),
    );
  }

  update(id: DownloadItemId, patch: Patch<NewDownloadItem>): DownloadItem | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const next = DownloadItemSchema.parse({
      ...applyPatch(current, patch),
      updatedAt: this.context.now(),
    });
    this.context.db
      .update(downloadItems)
      .set(toRow(downloadItems, next))
      .where(eq(downloadItems.id, id))
      .run();
    return this.get(id);
  }

  delete(id: DownloadItemId): boolean {
    return this.context.db.delete(downloadItems).where(eq(downloadItems.id, id)).run().changes > 0;
  }

  private select(where: SQL | undefined): DownloadItem[] {
    return this.context.db
      .select()
      .from(downloadItems)
      .where(where)
      .orderBy(desc(downloadItems.createdAt), sql`rowid desc`)
      .all()
      .map((row) => fromRow(DownloadItemSchema, row));
  }
}

export class BlocklistRepository {
  constructor(private readonly context: Context) {}

  /** Remembers the release's info hash and indexer too, so `find` works after it changes. */
  add(input: NewBlocklistEntry): BlocklistEntry {
    const entry = BlocklistEntrySchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: this.context.now(),
    });
    const release =
      entry.releaseId &&
      this.context.db
        .select({ infoHash: releases.infoHash, indexerId: releases.indexerId })
        .from(releases)
        .where(eq(releases.id, entry.releaseId))
        .get();
    this.context.db
      .insert(blocklist)
      .values(toRow(blocklist, { ...entry, ...release }))
      .run();
    return entry;
  }

  /**
   * The entry that blocks a release: the same info hash, or the same name at the same indexer. An
   * entry added without a release has no indexer, and blocks its name at all of them.
   */
  find(release: {
    infoHash?: InfoHash;
    releaseName: string;
    indexerId: IndexerId;
  }): BlocklistEntry | undefined {
    return this.select(
      or(
        ...filters(
          release.infoHash !== undefined && eq(blocklist.infoHash, release.infoHash),
          and(
            eq(blocklist.releaseName, release.releaseName),
            or(isNull(blocklist.indexerId), eq(blocklist.indexerId, release.indexerId)),
          ),
        ),
      ),
    )[0];
  }

  /** Newest first. */
  list(): BlocklistEntry[] {
    return this.select(undefined);
  }

  delete(id: BlocklistEntryId): boolean {
    return this.context.db.delete(blocklist).where(eq(blocklist.id, id)).run().changes > 0;
  }

  private select(where: SQL | undefined): BlocklistEntry[] {
    return this.context.db
      .select(columnsExcept(blocklist, 'infoHash', 'indexerId'))
      .from(blocklist)
      .where(where)
      .orderBy(desc(blocklist.createdAt), sql`rowid desc`)
      .all()
      .map((row) => fromRow(BlocklistEntrySchema, row));
  }
}
