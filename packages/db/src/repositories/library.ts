import { HistoryEventSchema, MediaFileSchema } from '@arrhub/contracts';
import type { HistoryEvent, MediaFile, MediaFileId, TitleId } from '@arrhub/contracts';
import { asc, desc, eq, getColumns, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Context } from '../context.js';
import { historyEvents, mediaFileEpisodes, mediaFiles } from '../schema/library.js';
import { applyPatch, fromRow, toRow } from './rows.js';
import type { Patch } from './rows.js';

export type NewMediaFile = Omit<MediaFile, 'id' | 'addedAt'>;
export type NewHistoryEvent = Omit<HistoryEvent, 'id' | 'createdAt'>;

/** Records of library files. Nothing here touches the disk. */
export class MediaFileRepository {
  constructor(private readonly context: Context) {}

  create(input: NewMediaFile): MediaFile {
    const file = MediaFileSchema.parse({
      ...input,
      id: this.context.newId(),
      addedAt: this.context.now(),
    });
    this.context.db.transaction((tx) => {
      tx.insert(mediaFiles).values(toRow(mediaFiles, file)).run();
      this.linkEpisodes(file);
    });
    return file;
  }

  get(id: MediaFileId): MediaFile | undefined {
    return this.select(eq(mediaFiles.id, id))[0];
  }

  findByPath(path: string): MediaFile | undefined {
    return this.select(eq(mediaFiles.path, path))[0];
  }

  /** Every file in the library. */
  list(): MediaFile[] {
    return this.select();
  }

  listByTitle(titleId: TitleId): MediaFile[] {
    return this.select(eq(mediaFiles.titleId, titleId));
  }

  update(id: MediaFileId, patch: Patch<NewMediaFile>): MediaFile | undefined {
    return this.context.db.transaction((tx) => {
      const current = this.get(id);
      if (!current) return undefined;
      const next = MediaFileSchema.parse(applyPatch(current, patch));
      tx.update(mediaFiles).set(toRow(mediaFiles, next)).where(eq(mediaFiles.id, id)).run();
      tx.delete(mediaFileEpisodes).where(eq(mediaFileEpisodes.mediaFileId, id)).run();
      this.linkEpisodes(next);
      return next;
    });
  }

  delete(id: MediaFileId): boolean {
    return this.context.db.delete(mediaFiles).where(eq(mediaFiles.id, id)).run().changes > 0;
  }

  private linkEpisodes(file: MediaFile): void {
    if (file.episodeIds.length === 0) return;
    this.context.db
      .insert(mediaFileEpisodes)
      .values(file.episodeIds.map((episodeId) => ({ mediaFileId: file.id, episodeId })))
      .run();
  }

  private select(where?: SQL): MediaFile[] {
    return this.context.db
      .select({
        ...getColumns(mediaFiles),
        episodeIds: sql<string>`(
          select json_group_array(id) from (
            select episodes.id from media_file_episodes
            join episodes on episodes.id = media_file_episodes.episode_id
            where media_file_episodes.media_file_id = media_files.id
            order by episodes.season_number, episodes.episode_number
          )
        )`,
      })
      .from(mediaFiles)
      .where(where)
      .orderBy(asc(mediaFiles.path))
      .all()
      .map((row) =>
        fromRow(MediaFileSchema, { ...row, episodeIds: JSON.parse(row.episodeIds) as unknown }),
      );
  }
}

export class HistoryRepository {
  constructor(private readonly context: Context) {}

  add(input: NewHistoryEvent): HistoryEvent {
    const event = HistoryEventSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: this.context.now(),
    });
    this.context.db.insert(historyEvents).values(toRow(historyEvents, event)).run();
    return event;
  }

  /** Newest first. */
  list(page: { limit: number; offset?: number; titleId?: TitleId }): HistoryEvent[] {
    return this.context.db
      .select()
      .from(historyEvents)
      .where(page.titleId && eq(historyEvents.titleId, page.titleId))
      .orderBy(desc(historyEvents.createdAt), sql`rowid desc`)
      .limit(page.limit)
      .offset(page.offset ?? 0)
      .all()
      .map((row) => fromRow(HistoryEventSchema, row));
  }
}
