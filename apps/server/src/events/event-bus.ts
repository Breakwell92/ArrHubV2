import { randomUUID } from 'node:crypto';
import { ServerEventSchema } from '@arrhub/contracts';
import type { ServerEvent } from '@arrhub/contracts';
import type { FastifyBaseLogger } from 'fastify';

export interface PublishedEvent {
  id: string;
  event: ServerEvent;
}

type Listener = (published: PublishedEvent) => void;

// At one queue update a second, a device can be gone for eight minutes and still catch up.
export const historySize = 500;

/** Carries events from the features to everyone listening, above all the event stream. */
export class EventBus {
  // Part of every id, so an id from before a restart is never mistaken for one of ours.
  readonly #run = randomUUID();
  readonly #log: FastifyBaseLogger;
  readonly #history: PublishedEvent[] = [];
  readonly #listeners = new Set<Listener>();
  #count = 0;

  constructor(log: FastifyBaseLogger) {
    this.#log = log;
  }

  get currentId(): string {
    return this.#idOf(this.#count);
  }

  /** Never throws, so announcing some work can't make it fail. */
  publish(event: ServerEvent): void {
    const parsed = ServerEventSchema.safeParse(event);
    if (!parsed.success) {
      this.#log.error({ err: parsed.error, type: event.type }, 'an event broke its contract');
      return;
    }
    this.#count += 1;
    const published = { id: this.currentId, event: parsed.data };
    this.#history.push(published);
    if (this.#history.length > historySize) this.#history.shift();
    for (const listener of [...this.#listeners]) {
      try {
        listener(published);
      } catch (error) {
        this.#log.error({ err: error, type: event.type }, 'an event listener failed');
      }
    }
  }

  /** Returns a function that stops listening. */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** The events after this id, or undefined when some of them are gone or the id isn't ours. */
  since(id: string): PublishedEvent[] | undefined {
    const index = this.#history.findIndex((published) => published.id === id);
    if (index >= 0) return this.#history.slice(index + 1);
    // The position just before the oldest event still has everything after it.
    return id === this.#idOf(this.#count - this.#history.length) ? [...this.#history] : undefined;
  }

  #idOf(count: number): string {
    return `${this.#run}-${String(count)}`;
  }
}
