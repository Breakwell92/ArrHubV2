import { randomUUID } from 'node:crypto';
import type { ChatMessage } from '@arrhub/ai';
import type {
  ChatConfirmOutcome,
  ChatConversation,
  ChatConversationId,
  ChatEntry,
} from '@arrhub/contracts';

export type PendingConfirm = NonNullable<ChatConversation['pendingConfirm']> & {
  answer: (outcome: ChatConfirmOutcome) => void;
};

export interface Conversation {
  id: ChatConversationId;
  /** A device's id, or `admin`. Nobody else sees the conversation. */
  owner: string;
  /** What the model is sent, trimmed to the limits on each turn. */
  messages: ChatMessage[];
  /** Set while a turn runs. Aborting it ends the turn. */
  turn?: AbortController;
  pending?: PendingConfirm;
  touchedAt: number;
}

export interface ChatStoreOptions {
  /** Conversations kept for one device. Starting another forgets its oldest idle one. */
  maxPerOwner?: number;
  /** An idle conversation is forgotten after this long. */
  idleMs?: number;
  /** Messages kept of one conversation. The model gets fewer, see `fitContext`. */
  maxMessages?: number;
  now?: () => number;
}

/**
 * The chat's conversations, in memory only: each belongs to the device that started it, and all
 * are gone when the server stops.
 */
export class ChatStore {
  readonly #conversations = new Map<ChatConversationId, Conversation>();
  readonly #maxPerOwner: number;
  readonly #idleMs: number;
  readonly #maxMessages: number;
  readonly #now: () => number;

  constructor({
    maxPerOwner = 10,
    idleMs = 24 * 60 * 60_000,
    maxMessages = 400,
    now = Date.now,
  }: ChatStoreOptions = {}) {
    this.#maxPerOwner = maxPerOwner;
    this.#idleMs = idleMs;
    this.#maxMessages = maxMessages;
    this.#now = now;
  }

  #sweep(): void {
    const before = this.#now() - this.#idleMs;
    for (const [id, conversation] of this.#conversations) {
      if (!conversation.turn && conversation.touchedAt < before) this.#conversations.delete(id);
    }
  }

  create(owner: string): Conversation {
    this.#sweep();
    const mine = [...this.#conversations.values()]
      .filter((conversation) => conversation.owner === owner && !conversation.turn)
      .sort((left, right) => left.touchedAt - right.touchedAt);
    for (const old of mine.slice(0, Math.max(0, mine.length - this.#maxPerOwner + 1))) {
      this.#conversations.delete(old.id);
    }
    const conversation: Conversation = {
      id: randomUUID(),
      owner,
      messages: [],
      touchedAt: this.#now(),
    };
    this.#conversations.set(conversation.id, conversation);
    return conversation;
  }

  /** Undefined for another device's conversation, as for one that doesn't exist. */
  get(owner: string, id: string): Conversation | undefined {
    this.#sweep();
    const conversation = this.#conversations.get(id);
    if (conversation?.owner !== owner) return undefined;
    conversation.touchedAt = this.#now();
    return conversation;
  }

  remove(conversation: Conversation): void {
    this.#conversations.delete(conversation.id);
  }

  /** Drops the oldest turns past the limit, from a message of the user, so calls keep results. */
  trim(conversation: Conversation): void {
    const { messages } = conversation;
    if (messages.length <= this.#maxMessages) return;
    let from = messages.length - this.#maxMessages;
    while (from < messages.length && messages[from]?.role !== 'user') from += 1;
    messages.splice(0, from);
  }

  all(): Conversation[] {
    return [...this.#conversations.values()];
  }
}

/** A conversation as the UI shows it. Anthropic's own blocks stay on the server. */
export const toEntries = (messages: readonly ChatMessage[]): ChatEntry[] =>
  messages.map((message): ChatEntry => {
    switch (message.role) {
      case 'user':
        return { role: 'user', text: message.text };
      case 'tool':
        return {
          role: 'tool',
          callId: message.callId,
          tool: message.name,
          isError: message.isError,
          content: message.content,
        };
      case 'assistant':
        return {
          role: 'assistant',
          text: message.text,
          toolCalls: message.toolCalls.map(({ id, name, input }) => ({
            callId: id,
            tool: name,
            input,
          })),
        };
    }
  });
