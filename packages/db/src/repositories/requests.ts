import { TitleRequestSchema } from '@arrhub/contracts';
import type { MemberId, TitleId, TitleRequest, TitleRequestId } from '@arrhub/contracts';
import { and, desc, eq } from 'drizzle-orm';
import type { Context } from '../context.js';
import { members } from '../schema/access.js';
import { titleRequests } from '../schema/requests.js';

export type NewTitleRequest = Pick<
  TitleRequest,
  'mediaType' | 'externalIds' | 'title' | 'year' | 'posterUrl'
>;

const toRequest = (row: typeof titleRequests.$inferSelect, name: string): TitleRequest => {
  const { memberId, year, posterUrl, titleId, decidedAt, ...rest } = row;
  return TitleRequestSchema.parse({
    ...rest,
    member: { id: memberId, name },
    ...(year !== null && { year }),
    ...(posterUrl !== null && { posterUrl }),
    ...(titleId !== null && { titleId }),
    ...(decidedAt !== null && { decidedAt }),
  });
};

/** Titles members asked for. They go when the member does. */
export class TitleRequestRepository {
  constructor(private readonly context: Context) {}

  /** Newest first: one person's, or everyone's. */
  list({ memberId }: { memberId?: MemberId } = {}): TitleRequest[] {
    return this.context.db
      .select()
      .from(titleRequests)
      .innerJoin(members, eq(members.id, titleRequests.memberId))
      .where(memberId === undefined ? undefined : eq(titleRequests.memberId, memberId))
      .orderBy(desc(titleRequests.createdAt), desc(titleRequests.id))
      .all()
      .map((row) => toRequest(row.title_requests, row.members.name));
  }

  get(id: TitleRequestId): TitleRequest | undefined {
    const row = this.context.db
      .select()
      .from(titleRequests)
      .innerJoin(members, eq(members.id, titleRequests.memberId))
      .where(eq(titleRequests.id, id))
      .get();
    return row && toRequest(row.title_requests, row.members.name);
  }

  create(memberId: MemberId, input: NewTitleRequest): TitleRequest | undefined {
    const id = this.context.newId() as TitleRequestId;
    const { mediaType, externalIds, title, year, posterUrl } = input;
    this.context.db
      .insert(titleRequests)
      .values({
        id,
        memberId,
        mediaType,
        externalIds,
        title,
        year: year ?? null,
        posterUrl: posterUrl ?? null,
        status: 'waiting',
        createdAt: this.context.now(),
      })
      .run();
    return this.get(id);
  }

  /** Answers a request that is waiting. Undefined when it isn't any more. */
  decide(
    id: TitleRequestId,
    status: 'approved' | 'declined',
    titleId?: TitleId,
  ): TitleRequest | undefined {
    const { changes } = this.context.db
      .update(titleRequests)
      .set({ status, titleId: titleId ?? null, decidedAt: this.context.now() })
      .where(and(eq(titleRequests.id, id), eq(titleRequests.status, 'waiting')))
      .run();
    return changes > 0 ? this.get(id) : undefined;
  }

  /** Who asked for a title that is in the library. */
  askersOf(titleId: TitleId): MemberId[] {
    const rows = this.context.db
      .selectDistinct({ memberId: titleRequests.memberId })
      .from(titleRequests)
      .where(eq(titleRequests.titleId, titleId))
      .all();
    return rows.map(({ memberId }) => memberId);
  }

  delete(id: TitleRequestId): void {
    this.context.db.delete(titleRequests).where(eq(titleRequests.id, id)).run();
  }
}
