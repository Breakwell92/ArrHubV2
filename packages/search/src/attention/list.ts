// Needs attention: everything that waits for the user's choice instead of a guess. One open item per
// title for each question, refreshed in place when it comes up again. Resolved items stay, as
// history.
import type {
  AttentionEntry,
  AttentionItem,
  AttentionItemId,
  AttentionKind,
  LanguageVerdict,
  ReleaseId,
  SearchRelease,
  ServerEvent,
  ShortlistEntry,
  ShortlistId,
  TitleId,
} from '@arrhub/contracts';

export type NewAttention = Omit<
  AttentionItem,
  'id' | 'resolved' | 'resolvedAt' | 'createdAt' | 'updatedAt'
>;

/** A change to an open item. Null clears an optional field. */
export interface AttentionChange {
  message?: string;
  offers?: ShortlistEntry[];
  shortlistId?: ShortlistId | null;
  releaseId?: ReleaseId | null;
  confidence?: number | null;
  verdict?: LanguageVerdict | null;
}

/** Where items are kept. `AttentionRepository` from `@arrhub/db` fits. */
export interface AttentionStore {
  create(input: NewAttention): AttentionItem;
  get(id: AttentionItemId): AttentionItem | undefined;
  update(id: AttentionItemId, patch: AttentionChange): AttentionItem | undefined;
  /** Resolving an item twice keeps the first date. */
  resolve(id: AttentionItemId): AttentionItem | undefined;
  /** Newest first. */
  listOpen(titleId?: TitleId): AttentionItem[];
  /** Newest first. */
  listResolved(): AttentionItem[];
  countOpen(): number;
}

/**
 * The kinds that ask the user to choose a release. A title has at most one of them open: a newer
 * question replaces an older one. While one is open, the title isn't searched automatically.
 */
export const choiceKinds: ReadonlySet<AttentionKind> = new Set([
  'nothing_meets_requirements',
  'approval_required',
  'low_confidence',
  'ai_unreachable',
]);

/** Items in the same group are the same question, so a title has one of each group open. */
const groupOf = (kind: AttentionKind): string => (choiceKinds.has(kind) ? 'choice' : kind);

/** Kinds about one download, so a title has one open for each release. */
const perRelease: ReadonlySet<AttentionKind> = new Set(['failed_check']);

/** What an entry shows beyond the item, when the caller already has it. */
export interface EntryDetails {
  titleName?: string | undefined;
  releases?: readonly SearchRelease[] | undefined;
}

export interface AttentionListQuery {
  resolved?: boolean | undefined;
  kind?: readonly AttentionKind[] | undefined;
  sort?: 'createdAt' | '-createdAt' | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface AttentionListDeps {
  store: AttentionStore;
  events: { publish(event: ServerEvent): void };
  /** The name of an item's title, for its entry. */
  titleName?: (titleId: TitleId) => string | undefined;
  /** The details of an item's release and offers, for its entry. */
  releases?: (item: AttentionItem) => readonly SearchRelease[];
}

/** The ids of the releases an item is about: its own release, then its offers. */
export const releaseIdsOf = (item: Pick<AttentionItem, 'releaseId' | 'offers'>): ReleaseId[] => [
  ...new Set([
    ...(item.releaseId ? [item.releaseId] : []),
    ...item.offers.map(({ releaseId }) => releaseId),
  ]),
];

export class AttentionList {
  readonly #deps: AttentionListDeps;

  constructor(deps: AttentionListDeps) {
    this.#deps = deps;
  }

  get(id: AttentionItemId): AttentionItem | undefined {
    return this.#deps.store.get(id);
  }

  countOpen(): number {
    return this.#deps.store.countOpen();
  }

  /** Whether the title has an open item of one of these kinds. */
  hasOpen(titleId: TitleId, kinds: ReadonlySet<AttentionKind>): boolean {
    return this.#deps.store.listOpen(titleId).some(({ kind }) => kinds.has(kind));
  }

  /**
   * Adds an item, or refreshes the open one that asks the same question: everything but its id and
   * creation date is replaced. An open item of another kind in the same group is resolved first.
   * A failed check is one question for each release, as each has its own paused download.
   * Either way `attention_added` goes out; a refreshed item keeps its id, so clients replace it.
   */
  raise(input: NewAttention, details: EntryDetails = {}): AttentionItem {
    const { store } = this.#deps;
    const group = groupOf(input.kind);
    const same = store
      .listOpen(input.titleId)
      .filter(
        (open) =>
          open.titleId === input.titleId &&
          open.indexerId === input.indexerId &&
          groupOf(open.kind) === group &&
          (!perRelease.has(input.kind) || open.releaseId === input.releaseId),
      );
    const current = same.find(({ kind }) => kind === input.kind);
    for (const other of same) if (other !== current) this.resolve(other.id);
    const item =
      (current &&
        store.update(current.id, {
          message: input.message,
          offers: input.offers,
          shortlistId: input.shortlistId ?? null,
          releaseId: input.releaseId ?? null,
          confidence: input.confidence ?? null,
          verdict: input.verdict ?? null,
        })) ??
      store.create(input);
    this.#deps.events.publish({
      type: 'attention_added',
      item: this.entry(item, details),
      openCount: store.countOpen(),
    });
    return item;
  }

  /** Resolves an item, keeping it as history. Announced only when it was open. */
  resolve(id: AttentionItemId): AttentionItem | undefined {
    const { store, events } = this.#deps;
    const before = store.get(id);
    if (!before) return undefined;
    if (before.resolved) return before;
    const item = store.resolve(id);
    events.publish({
      type: 'attention_resolved',
      attentionItemId: id,
      openCount: store.countOpen(),
    });
    return item;
  }

  /** The item with its title's name and the details of its releases. */
  entry(item: AttentionItem, details: EntryDetails = {}): AttentionEntry {
    const titleName =
      details.titleName ?? (item.titleId && this.#deps.titleName?.(item.titleId)) ?? undefined;
    const ids = new Set(releaseIdsOf(item));
    const known = details.releases ?? this.#deps.releases?.(item) ?? [];
    return {
      ...item,
      ...(titleName && { titleName }),
      releases: known.filter(({ id }) => ids.has(id)),
    };
  }

  /** One page of items, newest first unless sorted by `createdAt`. */
  list(query: AttentionListQuery = {}): { items: AttentionEntry[]; total: number } {
    const { store } = this.#deps;
    const { resolved, kind, sort = '-createdAt', page = 1, pageSize = 50 } = query;
    const items = [
      ...(resolved !== true ? store.listOpen() : []),
      ...(resolved !== false ? store.listResolved() : []),
    ].filter((item) => kind === undefined || kind.includes(item.kind));
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (sort === 'createdAt') items.reverse();
    const start = (page - 1) * pageSize;
    return {
      items: items.slice(start, start + pageSize).map((item) => this.entry(item)),
      total: items.length,
    };
  }
}
