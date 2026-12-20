import { TitleSchema } from '@arrhub/contracts';
import type { ExternalIds, MediaType, Title, TitleId } from '@arrhub/contracts';
import { and, eq, getColumns, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Context } from '../context.js';
import { externalIds, titles } from '../schema/media.js';
import { applyPatch, filters, fromRow, toRow } from './rows.js';
import type { Patch } from './rows.js';

export type NewTitle = Omit<Title, 'id' | 'createdAt' | 'updatedAt'>;

export class TitleRepository {
  constructor(private readonly context: Context) {}

  create(input: NewTitle): Title {
    const now = this.context.now();
    const title = TitleSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: now,
      updatedAt: now,
    });
    this.context.db.transaction((tx) => {
      tx.insert(titles).values(toRow(titles, title)).run();
      tx.insert(externalIds).values(externalIdRows(title)).run();
    });
    return title;
  }

  get(id: TitleId): Title | undefined {
    return this.select(eq(titles.id, id))[0];
  }

  /** Titles by name. Leave a filter out to get every value of it. */
  list(filter: { mediaType?: MediaType; monitored?: boolean } = {}): Title[] {
    return this.select(
      and(
        ...filters(
          filter.mediaType !== undefined && eq(titles.mediaType, filter.mediaType),
          filter.monitored !== undefined && eq(titles.monitored, filter.monitored),
        ),
      ),
    );
  }

  /**
   * Titles with this id at a metadata provider: one at most, except for anime, where several
   * AniList entries can share one TVDB, TMDB, IMDb or AniDB id.
   */
  listByExternalId(mediaType: MediaType, provider: keyof ExternalIds, value: string): Title[] {
    const matches = this.context.db
      .select({ titleId: externalIds.titleId })
      .from(externalIds)
      .where(
        and(
          eq(externalIds.provider, provider),
          eq(externalIds.mediaType, mediaType),
          eq(externalIds.value, value),
        ),
      );
    return this.select(inArray(titles.id, matches));
  }

  update(id: TitleId, patch: Patch<NewTitle>): Title | undefined {
    return this.context.db.transaction((tx) => {
      const current = this.get(id);
      if (!current) return undefined;
      const next = TitleSchema.parse({
        ...applyPatch(current, patch),
        updatedAt: this.context.now(),
      });
      tx.delete(externalIds).where(eq(externalIds.titleId, id)).run();
      tx.update(titles).set(toRow(titles, next)).where(eq(titles.id, id)).run();
      tx.insert(externalIds).values(externalIdRows(next)).run();
      return next;
    });
  }

  /**
   * Also deletes its seasons, episodes, file records, shortlists, picks, grabs, download items,
   * history and Needs attention items. Releases and the blocklist stay.
   */
  delete(id: TitleId): boolean {
    return this.context.db.delete(titles).where(eq(titles.id, id)).run().changes > 0;
  }

  private select(where: SQL | undefined): Title[] {
    return this.context.db
      .select({
        ...getColumns(titles),
        externalIds: sql<string>`(
          select json_group_object(provider, value) from external_ids
          where external_ids.title_id = titles.id
        )`,
      })
      .from(titles)
      .where(where)
      .orderBy(sql`coalesce(titles.sort_title, titles.title) collate nocase`, titles.year)
      .all()
      .map((row) =>
        fromRow(TitleSchema, { ...row, externalIds: JSON.parse(row.externalIds) as unknown }),
      );
  }
}

const externalIdRows = (title: Title): (typeof externalIds.$inferInsert)[] =>
  (Object.entries(title.externalIds) as [keyof ExternalIds, string][]).map(([provider, value]) => ({
    titleId: title.id,
    mediaType: title.mediaType,
    provider,
    value,
  }));
