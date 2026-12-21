import { EpisodeSchema, SeasonSchema } from '@arrhub/contracts';
import type { Episode, EpisodeId, IsoDate, Season, SeasonId, TitleId } from '@arrhub/contracts';
import { and, asc, eq, getColumns, gte, inArray, lte } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Context } from '../context.js';
import { episodes, seasons } from '../schema/media.js';
import { fromRow, toRow } from './rows.js';

export type SeasonInput = Omit<Season, 'id' | 'titleId' | 'createdAt' | 'updatedAt'>;
/** The season is found by its number. */
export type EpisodeInput = Omit<Episode, 'id' | 'titleId' | 'seasonId' | 'createdAt' | 'updatedAt'>;

export class SeasonRepository {
  constructor(private readonly context: Context) {}

  /**
   * Adds or refreshes a title's seasons, matched by number. A season that already exists keeps
   * its id and its monitored flag, which is the user's choice. Seasons not given are left alone.
   */
  upsert(titleId: TitleId, input: readonly SeasonInput[]): Season[] {
    return this.context.db.transaction((tx) => {
      const known = new Map(
        this.listByTitle(titleId).map((season) => [season.seasonNumber, season]),
      );
      return input.map((item) => {
        const now = this.context.now();
        const current = known.get(item.seasonNumber);
        const season = SeasonSchema.parse({
          ...item,
          id: current?.id ?? this.context.newId(),
          titleId,
          monitored: current?.monitored ?? item.monitored,
          createdAt: current?.createdAt ?? now,
          updatedAt: now,
        });
        const row = toRow(seasons, season);
        tx.insert(seasons).values(row).onConflictDoUpdate({ target: seasons.id, set: row }).run();
        known.set(season.seasonNumber, season);
        return season;
      });
    });
  }

  get(id: SeasonId): Season | undefined {
    const row = this.context.db.select().from(seasons).where(eq(seasons.id, id)).get();
    return row && fromRow(SeasonSchema, row);
  }

  listByTitle(titleId: TitleId): Season[] {
    return this.context.db
      .select()
      .from(seasons)
      .where(eq(seasons.titleId, titleId))
      .orderBy(asc(seasons.seasonNumber))
      .all()
      .map((row) => fromRow(SeasonSchema, row));
  }

  setMonitored(id: SeasonId, monitored: boolean): Season | undefined {
    this.context.db
      .update(seasons)
      .set({ monitored, updatedAt: this.context.now() })
      .where(eq(seasons.id, id))
      .run();
    return this.get(id);
  }

  /** Keeps the season's episodes. */
  delete(id: SeasonId): boolean {
    return this.context.db.delete(seasons).where(eq(seasons.id, id)).run().changes > 0;
  }
}

export class EpisodeRepository {
  constructor(private readonly context: Context) {}

  /**
   * Adds or refreshes a title's episodes, matched by season and episode number. An episode that
   * already exists keeps its id and its monitored flag. Episodes not given are left alone.
   */
  upsert(titleId: TitleId, input: readonly EpisodeInput[]): Episode[] {
    return this.context.db.transaction((tx) => {
      const key = (item: EpisodeInput) =>
        `${String(item.seasonNumber)}x${String(item.episodeNumber)}`;
      const known = new Map(this.listByTitle(titleId).map((episode) => [key(episode), episode]));
      const seasonIds = new Map(
        tx
          .select({ id: seasons.id, seasonNumber: seasons.seasonNumber })
          .from(seasons)
          .where(eq(seasons.titleId, titleId))
          .all()
          .map((season) => [season.seasonNumber, season.id]),
      );
      return input.map((item) => {
        const now = this.context.now();
        const current = known.get(key(item));
        const seasonId = seasonIds.get(item.seasonNumber);
        const episode = EpisodeSchema.parse({
          ...item,
          id: current?.id ?? this.context.newId(),
          titleId,
          ...(seasonId && { seasonId }),
          monitored: current?.monitored ?? item.monitored,
          createdAt: current?.createdAt ?? now,
          updatedAt: now,
        });
        const row = toRow(episodes, episode);
        tx.insert(episodes).values(row).onConflictDoUpdate({ target: episodes.id, set: row }).run();
        known.set(key(item), episode);
        return episode;
      });
    });
  }

  get(id: EpisodeId): Episode | undefined {
    return this.select(eq(episodes.id, id))[0];
  }

  /** In season and episode order. */
  listByTitle(titleId: TitleId): Episode[] {
    return this.select(eq(episodes.titleId, titleId));
  }

  /** Every title's episodes that air from one day to another, both included, by date. */
  listByAirDate(from: IsoDate, to: IsoDate): Episode[] {
    return this.select(and(gte(episodes.airDate, from), lte(episodes.airDate, to)), [
      asc(episodes.airDate),
    ]);
  }

  setMonitored(ids: readonly EpisodeId[], monitored: boolean): void {
    this.context.db
      .update(episodes)
      .set({ monitored, updatedAt: this.context.now() })
      .where(inArray(episodes.id, [...ids]))
      .run();
  }

  /**
   * Gives an episode new numbers, keeping its id, so its files and monitored flag stay with it.
   * Throws when another episode of the title has those numbers. Undefined when there is no such
   * episode.
   */
  renumber(
    id: EpisodeId,
    numbers: Pick<Episode, 'seasonNumber' | 'episodeNumber'>,
  ): Episode | undefined {
    const { seasonNumber, episodeNumber } = numbers;
    this.context.db
      .update(episodes)
      .set({ seasonNumber, episodeNumber, updatedAt: this.context.now() })
      .where(eq(episodes.id, id))
      .run();
    return this.get(id);
  }

  delete(id: EpisodeId): boolean {
    return this.context.db.delete(episodes).where(eq(episodes.id, id)).run().changes > 0;
  }

  private select(where: SQL | undefined, order: SQL[] = []): Episode[] {
    return this.context.db
      .select({ ...getColumns(episodes), seasonId: seasons.id })
      .from(episodes)
      .leftJoin(
        seasons,
        and(eq(seasons.titleId, episodes.titleId), eq(seasons.seasonNumber, episodes.seasonNumber)),
      )
      .where(where)
      .orderBy(
        ...order,
        asc(episodes.titleId),
        asc(episodes.seasonNumber),
        asc(episodes.episodeNumber),
      )
      .all()
      .map((row) => fromRow(EpisodeSchema, row));
  }
}
