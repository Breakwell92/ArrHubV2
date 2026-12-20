import { LanguageVerdictSchema, ReleaseSchema } from '@arrhub/contracts';
import type { InfoHash, LanguageVerdict, Release, ReleaseId } from '@arrhub/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Context } from '../context.js';
import { releases } from '../schema/releases.js';
import { columnsExcept, filters, fromRow, toRow } from './rows.js';

export type SeenRelease = Omit<Release, 'id' | 'createdAt'>;

const releaseColumns = columnsExcept(releases, 'verdict');

export class ReleaseRepository {
  constructor(private readonly context: Context) {}

  /**
   * Stores a release, or refreshes it when it was seen before, so each is stored once. The latest
   * sighting wins, but the id, the first-seen date, the cached verdict, and an info hash or title
   * that this sighting lacks are kept.
   */
  record(seen: SeenRelease): Release {
    return this.context.db.transaction((tx) => {
      const known = this.findKnown(seen);
      const titleId = seen.titleId ?? known?.titleId;
      const seasonId = seen.seasonId ?? (titleId === known?.titleId ? known?.seasonId : undefined);
      const infoHash = seen.infoHash ?? known?.infoHash;
      const release = ReleaseSchema.parse({
        ...seen,
        ...(titleId && { titleId }),
        ...(seasonId && { seasonId }),
        ...(infoHash && { infoHash }),
        id: known?.id ?? this.context.newId(),
        createdAt: known?.createdAt ?? this.context.now(),
      });
      const row = toRow(releases, release, ['verdict']);
      const saved = tx
        .insert(releases)
        .values(row)
        .onConflictDoUpdate({ target: releases.id, set: row })
        .returning(releaseColumns)
        .get();
      return fromRow(ReleaseSchema, saved);
    });
  }

  get(id: ReleaseId): Release | undefined {
    return this.find(eq(releases.id, id));
  }

  findByInfoHash(infoHash: InfoHash): Release | undefined {
    return this.find(eq(releases.infoHash, infoHash));
  }

  /** The cached language verdict, if the engine has judged this release. */
  getVerdict(id: ReleaseId): LanguageVerdict | undefined {
    const row = this.context.db
      .select({ verdict: releases.verdict })
      .from(releases)
      .where(eq(releases.id, id))
      .get();
    return row?.verdict ? LanguageVerdictSchema.parse(row.verdict) : undefined;
  }

  /** False when there is no such release. */
  saveVerdict(id: ReleaseId, verdict: LanguageVerdict): boolean {
    return (
      this.context.db
        .update(releases)
        .set({ verdict: LanguageVerdictSchema.parse(verdict) })
        .where(eq(releases.id, id))
        .run().changes > 0
    );
  }

  /**
   * The info hash says which torrent it is. Without one on both sides, the indexer's own id does,
   * or the download link when the indexer gives no id.
   */
  private findKnown(seen: SeenRelease): Release | undefined {
    const byHash = seen.infoHash && this.findByInfoHash(seen.infoHash);
    if (byHash) return byHash;
    const sameOffer = seen.guid
      ? eq(releases.guid, seen.guid)
      : and(eq(releases.downloadUrl, seen.downloadUrl), isNull(releases.guid));
    return this.find(
      and(
        eq(releases.indexerId, seen.indexerId),
        sameOffer,
        // A known release with another hash is another torrent.
        ...filters(seen.infoHash !== undefined && isNull(releases.infoHash)),
      ),
    );
  }

  private find(where: SQL | undefined): Release | undefined {
    const row = this.context.db.select(releaseColumns).from(releases).where(where).get();
    return row && fromRow(ReleaseSchema, row);
  }
}
