import { MemberSchema } from '@arrhub/contracts';
import type { Hash, IsoDateTime, Member, MemberId } from '@arrhub/contracts';
import { and, asc, eq, gt, ne } from 'drizzle-orm';
import type { Context } from '../context.js';
import { invites, members } from '../schema/access.js';

export type NewMember = Pick<Member, 'name' | 'role' | 'canDownload'>;

const nameKeyOf = (name: string) => name.normalize('NFKC').trim().toLowerCase();

const toMember = (row: typeof members.$inferSelect): Member => {
  const { id, name, role, canDownload, createdAt, passwordHash } = row;
  const joined = passwordHash !== null;
  return MemberSchema.parse({ id, name, role, canDownload, joined, createdAt });
};

/** The people who may sign in, and the invites that let them. */
export class MemberRepository {
  constructor(private readonly context: Context) {}

  /** By name. */
  list(): Member[] {
    return this.context.db.select().from(members).orderBy(asc(members.nameKey)).all().map(toMember);
  }

  get(id: MemberId): Member | undefined {
    const row = this.context.db.select().from(members).where(eq(members.id, id)).get();
    return row && toMember(row);
  }

  /** Whether someone else already has this name, whatever its case. */
  isNameTaken(name: string, except?: MemberId): boolean {
    const same = eq(members.nameKey, nameKeyOf(name));
    const where = except === undefined ? same : and(same, ne(members.id, except));
    return (
      this.context.db.select({ id: members.id }).from(members).where(where).get() !== undefined
    );
  }

  create(input: NewMember): Member {
    const row = this.context.db
      .insert(members)
      .values({
        id: this.context.newId() as MemberId,
        name: input.name,
        nameKey: nameKeyOf(input.name),
        role: input.role,
        canDownload: input.canDownload,
        createdAt: this.context.now(),
      })
      .returning()
      .get();
    return toMember(row);
  }

  /** Leave a field out, or undefined, to keep it. */
  update(
    id: MemberId,
    { name, role, canDownload }: { [K in keyof NewMember]?: NewMember[K] | undefined },
  ): Member | undefined {
    const changes = {
      ...(name !== undefined && { name, nameKey: nameKeyOf(name) }),
      ...(role !== undefined && { role }),
      ...(canDownload !== undefined && { canDownload }),
    };
    if (Object.keys(changes).length > 0) {
      this.context.db.update(members).set(changes).where(eq(members.id, id)).run();
    }
    return this.get(id);
  }

  /** Their devices, tokens and invite go with them. */
  remove(id: MemberId): boolean {
    return this.context.db.delete(members).where(eq(members.id, id)).run().changes > 0;
  }

  /** For signing in only. The hash is undefined until they have chosen a password. */
  findPassword(name: string): { memberId: MemberId; passwordHash: string | undefined } | undefined {
    const row = this.context.db
      .select({ memberId: members.id, passwordHash: members.passwordHash })
      .from(members)
      .where(eq(members.nameKey, nameKeyOf(name)))
      .get();
    return row && { memberId: row.memberId, passwordHash: row.passwordHash ?? undefined };
  }

  /** Replaces any earlier invite, so only the latest works. */
  setInvite(memberId: MemberId, secretHash: Hash, expiresAt: IsoDateTime): void {
    const values = { secretHash, expiresAt, createdAt: this.context.now() };
    this.context.db
      .insert(invites)
      .values({ memberId, ...values })
      .onConflictDoUpdate({ target: invites.memberId, set: values })
      .run();
  }

  /** Who an invite is for. Undefined when it is unknown, used or expired. */
  findInvite(secretHash: Hash): { member: Member; expiresAt: IsoDateTime } | undefined {
    const row = this.context.db
      .select()
      .from(invites)
      .innerJoin(members, eq(members.id, invites.memberId))
      .where(and(eq(invites.secretHash, secretHash), gt(invites.expiresAt, this.context.now())))
      .get();
    return row && { member: toMember(row.members), expiresAt: row.invites.expiresAt };
  }

  /**
   * Uses the invite up and sets the password, in one step, so of two people with the same link
   * only the first gets in. Undefined when the invite no longer works.
   */
  acceptInvite(secretHash: Hash, passwordHash: string): Member | undefined {
    return this.context.db.transaction((tx) => {
      const used = tx
        .delete(invites)
        .where(and(eq(invites.secretHash, secretHash), gt(invites.expiresAt, this.context.now())))
        .returning({ memberId: invites.memberId })
        .get() as { memberId: MemberId } | undefined;
      if (!used) return undefined;
      const row = tx
        .update(members)
        .set({ passwordHash })
        .where(eq(members.id, used.memberId))
        .returning()
        .get();
      return row && toMember(row);
    });
  }
}
