import type { GamePlatform, IndexerId, TitleId } from '@arrhub/contracts';
import { and, asc, eq } from 'drizzle-orm';
import type { Context } from '../context.js';
import { gameCategoryPlatforms, gamePlatforms } from '../schema/games.js';

export interface GamePlatformChoice {
  platform: GamePlatform;
  monitored: boolean;
}

/** The platforms each game is wanted on, in the order the person gave them. */
export class GamePlatformRepository {
  constructor(private readonly context: Context) {}

  list(titleId: TitleId): GamePlatformChoice[] {
    return this.context.db
      .select({ platform: gamePlatforms.platform, monitored: gamePlatforms.monitored })
      .from(gamePlatforms)
      .where(eq(gamePlatforms.titleId, titleId))
      .orderBy(asc(gamePlatforms.position))
      .all();
  }

  /** Replaces the game's platforms with these, in this order. */
  set(titleId: TitleId, platforms: readonly GamePlatformChoice[]): GamePlatformChoice[] {
    this.context.db.transaction((tx) => {
      tx.delete(gamePlatforms).where(eq(gamePlatforms.titleId, titleId)).run();
      platforms.forEach(({ platform, monitored }, position) => {
        tx.insert(gamePlatforms).values({ titleId, platform, monitored, position }).run();
      });
    });
    return this.list(titleId);
  }
}

/** Each indexer's game categories whose platforms were changed in the settings. */
export class GameCategoryPlatformRepository {
  constructor(private readonly context: Context) {}

  /** Category id to the platforms it holds, for one indexer. */
  get(indexerId: IndexerId): Map<number, GamePlatform[]> {
    const rows = this.context.db
      .select()
      .from(gameCategoryPlatforms)
      .where(eq(gameCategoryPlatforms.indexerId, indexerId))
      .all();
    return new Map(rows.map(({ categoryId, platforms }) => [categoryId, platforms]));
  }

  /** Every indexer's changed categories. */
  all(): Map<IndexerId, Map<number, GamePlatform[]>> {
    const all = new Map<IndexerId, Map<number, GamePlatform[]>>();
    for (const row of this.context.db.select().from(gameCategoryPlatforms).all()) {
      const one = all.get(row.indexerId) ?? new Map<number, GamePlatform[]>();
      one.set(row.categoryId, row.platforms);
      all.set(row.indexerId, one);
    }
    return all;
  }

  /** Sets a category's platforms, or with `null` puts back its definition's. */
  set(indexerId: IndexerId, categoryId: number, platforms: readonly GamePlatform[] | null): void {
    const { db } = this.context;
    if (platforms === null) {
      db.delete(gameCategoryPlatforms)
        .where(
          and(
            eq(gameCategoryPlatforms.indexerId, indexerId),
            eq(gameCategoryPlatforms.categoryId, categoryId),
          ),
        )
        .run();
      return;
    }
    db.insert(gameCategoryPlatforms)
      .values({ indexerId, categoryId, platforms: [...platforms] })
      .onConflictDoUpdate({
        target: [gameCategoryPlatforms.indexerId, gameCategoryPlatforms.categoryId],
        set: { platforms: [...platforms] },
      })
      .run();
  }
}
