// The user's answers to Needs attention. Each is one call that does its work, then resolves the item.
// Should the work fail, the item stays open to try again.
import { attentionActions } from '@arrhub/contracts';
import type {
  AttentionAction,
  AttentionItem,
  AttentionItemId,
  AttentionKind,
  CallOptions,
  CheckResult,
  ReleaseId,
  ShortlistId,
  TitleId,
} from '@arrhub/contracts';
import { releaseIdsOf } from './list.js';
import type { AttentionList } from './list.js';

export type AttentionActionName = AttentionAction['action'];

/** An action that can't go ahead, with a message to show. */
export class AttentionError extends Error {
  override readonly name = 'AttentionError';

  constructor(
    readonly kind: 'not_found' | 'not_allowed' | 'resolved' | 'busy' | 'vpn',
    message: string,
  ) {
    super(message);
  }
}

/** What the actions do outside the list. The server builds it from the orchestrator and others. */
export interface AttentionResponder {
  /**
   * Grabs a release for a title as the user's own choice: the VPN check applies, the language
   * gate doesn't. Throws when nothing was sent.
   */
  grab(
    titleId: TitleId,
    releaseId: ReleaseId,
    options: CallOptions & { reason: string; shortlistId?: ShortlistId },
  ): Promise<unknown>;
  /** Starts searching for what the title still needs, in the background. */
  searchAgain(titleId: TitleId): void;
  /** Keeps a release from being grabbed again for the title. */
  blocklist(titleId: TitleId, releaseId: ReleaseId, note: string): void;
  /** Turns on the title's "wait for a match". */
  waitForMatch(titleId: TitleId): void;
  /**
   * Fails the release's grab: removes its torrent and data, blocklists it and searches again.
   * Answers false when the release has no grab to fail.
   */
  failGrab?(
    titleId: TitleId,
    releaseId: ReleaseId,
    reason: string,
    options?: CallOptions,
  ): Promise<boolean>;
  /** Runs the VPN check again. */
  recheckVpn?(options?: CallOptions): Promise<CheckResult>;
}

export interface ActionContext {
  item: AttentionItem;
  action: AttentionAction;
  signal?: AbortSignal | undefined;
  /**
   * Resolves the item now, before work that could raise a new one, such as a search. Otherwise it
   * is resolved once the handler returns.
   */
  resolve: () => void;
}

export type ActionHandler = (context: ActionContext) => Promise<void> | void;

export interface AttentionActionsDeps {
  list: AttentionList;
  responder: AttentionResponder;
}

const titleOf = ({ titleId }: AttentionItem): TitleId =>
  titleId ?? fail('not_allowed', 'This item is not about a title');

/** Reads "low confidence" for `low_confidence`. */
const named = (name: string) => name.replaceAll('_', ' ');

export class AttentionActions {
  readonly #deps: AttentionActionsDeps;
  readonly #handlers = new Map<string, ActionHandler>();
  readonly #acting = new Set<AttentionItemId>();

  constructor(deps: AttentionActionsDeps) {
    this.#deps = deps;
  }

  /**
   * Replaces what an action does for one kind, such as "keep anyway" on a failed check. The item
   * is still checked first and resolved after.
   */
  handle(kind: AttentionKind, action: AttentionActionName, handler: ActionHandler): void {
    this.#handlers.set(`${kind}:${action}`, handler);
  }

  /**
   * Takes an action and resolves the item. Throws `not_found` for an unknown item or a release it
   * doesn't offer, `resolved` when it is already resolved, `not_allowed` for an action its kind
   * doesn't allow, and `busy` while another action on it runs. The responder's errors pass through.
   */
  async act(
    id: AttentionItemId,
    action: AttentionAction,
    options: { signal?: AbortSignal } = {},
  ): Promise<AttentionItem> {
    const { list } = this.#deps;
    const item = list.get(id) ?? fail('not_found', 'No such item');
    if (item.resolved) fail('resolved', 'This item is already resolved');
    if (!attentionActions[item.kind].includes(action.action)) {
      fail('not_allowed', `A ${named(item.kind)} item does not allow ${named(action.action)}`);
    }
    if (this.#acting.has(id)) fail('busy', 'An action on this item is still running');
    this.#acting.add(id);
    try {
      const handler =
        this.#handlers.get(`${item.kind}:${action.action}`) ?? this.#default(action.action);
      let resolved: AttentionItem | undefined;
      await handler({
        item,
        action,
        signal: options.signal,
        resolve: () => {
          resolved ??= list.resolve(id);
        },
      });
      return resolved ?? list.resolve(id) ?? item;
    } finally {
      this.#acting.delete(id);
    }
  }

  #default(action: AttentionActionName): ActionHandler {
    switch (action) {
      case 'grab':
        return (context) => this.#grab(context);
      case 'search_again':
        return (context) => this.#searchAgain(context);
      case 'wait_for_match':
        return ({ item }) => {
          this.#deps.responder.waitForMatch(titleOf(item));
        };
      case 'keep_anyway':
      case 'dismiss':
        return () => undefined;
    }
  }

  async #grab({ item, action, signal }: ActionContext): Promise<void> {
    if (action.action !== 'grab') return;
    const titleId = titleOf(item);
    if (!releaseIdsOf(item).includes(action.releaseId)) {
      fail('not_found', 'That release is not one this item offers');
    }
    await this.#deps.responder.grab(titleId, action.releaseId, {
      reason: `Chosen in Needs attention, from a ${named(item.kind)} item`,
      ...(item.shortlistId && { shortlistId: item.shortlistId }),
      ...(signal && { signal }),
    });
  }

  async #searchAgain({ item, signal, resolve }: ActionContext): Promise<void> {
    const { responder } = this.#deps;
    const options = signal ? { signal } : {};
    if (item.kind === 'vpn_check_failed' && item.titleId === undefined) {
      const check = (await responder.recheckVpn?.(options)) ?? { ok: true };
      if (!check.ok) fail('vpn', check.message ?? 'The VPN check still fails');
      return;
    }
    const titleId = titleOf(item);
    const { releaseId } = item;
    if (item.kind === 'failed_check' && releaseId) {
      // Removes the download and searches again itself.
      if (await responder.failGrab?.(titleId, releaseId, item.message, options)) return;
      responder.blocklist(titleId, releaseId, item.message);
    }
    // The user turned the release down, so the same search wouldn't offer it again.
    if ((item.kind === 'low_confidence' || item.kind === 'approval_required') && releaseId) {
      responder.blocklist(titleId, releaseId, `Turned down in Needs attention: ${item.message}`);
    }
    resolve();
    responder.searchAgain(titleId);
  }
}

function fail(kind: AttentionError['kind'], message: string): never {
  throw new AttentionError(kind, message);
}
