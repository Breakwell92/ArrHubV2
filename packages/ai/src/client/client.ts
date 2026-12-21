import type {
  AiClient,
  AiCompletion,
  AiFallback,
  AiRequest,
  AiStatus,
  CallOptions,
} from '@arrhub/contracts';
import { streamChat } from '../chat/stream.js';
import type {
  ChatAnswer,
  ChatCallOptions,
  ChatMessage,
  ChatModel,
  ChatRequest,
} from '../chat/types.js';
import { ask, EndpointError, ping } from './endpoint.js';
import type { AiEndpoint, OutputMode, Question } from './endpoint.js';
import { readJson, toJsonSchema } from './schema.js';
import { scrubText } from './scrub.js';

export type AiSlot = 'local' | 'frontier';

/** What the client is built from: the AI settings, with the stored keys. */
export interface AiClientSettings {
  local?: AiEndpoint | undefined;
  fallback: AiFallback;
  frontier?: AiEndpoint | undefined;
  timeoutSeconds: number;
}

export interface AiClientOptions {
  /** After the local model gives no answer, go straight to the fallback for this long. */
  localPauseMs?: number;
  /** For tests. */
  now?: () => number;
}

type Attempt<T> = { ok: true; value: T } | { ok: false; reason: string; down: boolean };

const names: Record<AiSlot, string> = { local: 'the local model', frontier: 'the frontier model' };

/**
 * The one client for every AI call. It asks the local model, and then the frontier model when the
 * fallback is on. Each call has a timeout, because the local model's GPU is shared.
 *
 * Every prompt is scrubbed of keys, passkeys, tracker links and folders first. That can't tell
 * where text came from, so callers must never pass TMDB data (titles, overviews, ratings, cast,
 * anything stored from it): TMDB's terms forbid AI use. Build prompts from release names, indexer
 * data, file names, the user's own words and non-TMDB sources such as AniList. See `aiPrompt`.
 */
export class HttpAiClient implements AiClient, ChatModel {
  readonly #settings: AiClientSettings;
  readonly #localPauseMs: number;
  readonly #now: () => number;
  // Servers that refused a JSON schema get the schema in the prompt instead.
  readonly #modes = new Map<AiSlot, OutputMode>();
  #localDownUntil = 0;

  constructor(settings: AiClientSettings, { localPauseMs = 60_000, now }: AiClientOptions = {}) {
    this.#settings = settings;
    this.#localPauseMs = localPauseMs;
    this.#now = now ?? Date.now;
  }

  /** The endpoints to try, in order. */
  #endpoints(): [AiSlot, AiEndpoint][] {
    const { local, fallback, frontier } = this.#settings;
    const list: [AiSlot, AiEndpoint][] = [];
    if (local) list.push(['local', local]);
    if (fallback === 'frontier' && frontier) list.push(['frontier', frontier]);
    return list;
  }

  #secrets(): string[] {
    return this.#endpoints().flatMap(([, { apiKey }]) => (apiKey ? [apiKey] : []));
  }

  #signal(timeoutMs: number, caller: AbortSignal | undefined): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs);
    return caller ? AbortSignal.any([caller, timeout]) : timeout;
  }

  async complete<T>(request: AiRequest<T>, options: CallOptions = {}): Promise<AiCompletion<T>> {
    options.signal?.throwIfAborted();
    const endpoints = this.#endpoints();
    if (endpoints.length === 0) return { reachable: false, reason: 'No AI is set up' };
    const secrets = this.#secrets();
    const question: Question = {
      system: scrubText(request.system, secrets),
      prompt: scrubText(request.prompt, secrets),
      jsonSchema: toJsonSchema(request.schema),
    };
    const reasons: string[] = [];
    for (const [slot, endpoint] of endpoints) {
      if (slot === 'local' && this.#now() < this.#localDownUntil) {
        reasons.push(`${names.local} gave no answer a moment ago`);
        continue;
      }
      const attempt = await this.#attempt(slot, endpoint, question, request, options.signal);
      if (attempt.ok) {
        if (slot === 'local') this.#localDownUntil = 0;
        return { reachable: true, endpoint: slot, model: endpoint.model, value: attempt.value };
      }
      if (slot === 'local' && attempt.down) {
        this.#localDownUntil = this.#now() + this.#localPauseMs;
      }
      reasons.push(`${names[slot]}: ${attempt.reason}`);
    }
    return { reachable: false, reason: capitalise(reasons.join('; ')) };
  }

  /** Asks one endpoint. An answer that fails the schema is asked for once more. */
  async #attempt<T>(
    slot: AiSlot,
    endpoint: AiEndpoint,
    question: Question,
    request: AiRequest<T>,
    caller: AbortSignal | undefined,
  ): Promise<Attempt<T>> {
    const timeoutMs = request.timeoutMs ?? this.#settings.timeoutSeconds * 1000;
    const signal = this.#signal(timeoutMs, caller);
    let invalid = 0;
    for (;;) {
      const mode = this.#modes.get(slot) ?? 'schema';
      try {
        const text = await ask(endpoint, question, mode, signal);
        const parsed = request.schema.safeParse(text === undefined ? undefined : readJson(text));
        if (parsed.success) return { ok: true, value: parsed.data };
      } catch (error) {
        if (caller?.aborted) throw caller.reason;
        if (signal.aborted) {
          return { ok: false, reason: `no answer within ${seconds(timeoutMs)}`, down: true };
        }
        if (error instanceof EndpointError) {
          if (error.kind === 'rejected' && mode === 'schema') {
            this.#modes.set(slot, 'instructed');
            continue;
          }
          if (error.kind !== 'bad') {
            return { ok: false, reason: error.message, down: error.kind === 'down' };
          }
        } else if (!(error instanceof SyntaxError)) {
          throw error;
        }
      }
      invalid += 1;
      if (invalid > 1) {
        return { ok: false, reason: 'its answer did not match the schema twice', down: false };
      }
    }
  }

  /**
   * One streamed answer of a chat, with tools, from the local model and then the fallback. A
   * model that fails before any of its answer was shown makes way for the next; one that fails
   * part way through ends the answer (`cutOff`), as what was shown can't be taken back. The
   * timeout counts from the last bytes that came, so a long answer isn't cut off.
   *
   * Everything sent is scrubbed, as in `complete`, and the same rule holds: no TMDB data.
   */
  async chat(request: ChatRequest, options: ChatCallOptions = {}): Promise<ChatAnswer> {
    const { signal: caller, onText } = options;
    caller?.throwIfAborted();
    const endpoints = this.#endpoints();
    if (endpoints.length === 0)
      return { reachable: false, reason: 'No AI is set up', cutOff: false };
    const secrets = this.#secrets();
    const scrubbed: ChatRequest = {
      system: scrubText(request.system, secrets),
      messages: request.messages.map((message) => scrubMessage(message, secrets)),
      tools: request.tools,
    };
    const timeoutMs = this.#settings.timeoutSeconds * 1000;
    const reasons: string[] = [];
    for (const [slot, endpoint] of endpoints) {
      if (slot === 'local' && this.#now() < this.#localDownUntil) {
        reasons.push(`${names.local} gave no answer a moment ago`);
        continue;
      }
      const idle = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const restart = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          idle.abort(new Error('timed out'));
        }, timeoutMs);
      };
      restart();
      const signal = caller ? AbortSignal.any([caller, idle.signal]) : idle.signal;
      // An object, as the callback below changes it.
      const progress = { shown: false };
      try {
        const turn = await streamChat(endpoint, scrubbed, {
          signal,
          onBytes: restart,
          onText: (text) => {
            progress.shown = true;
            onText?.(text);
          },
        });
        if (slot === 'local') this.#localDownUntil = 0;
        return { reachable: true, endpoint: slot, model: endpoint.model, turn };
      } catch (error) {
        if (caller?.aborted) throw caller.reason;
        let reason: string;
        let down: boolean;
        if (idle.signal.aborted) {
          reason = `no answer within ${seconds(timeoutMs)}`;
          down = true;
        } else if (error instanceof EndpointError) {
          reason = error.message;
          down = error.kind === 'down';
        } else {
          throw error;
        }
        if (slot === 'local' && down && !progress.shown)
          this.#localDownUntil = this.#now() + this.#localPauseMs;
        if (progress.shown) {
          return {
            reachable: false,
            reason: capitalise(`${names[slot]}: ${reason}`),
            cutOff: true,
          };
        }
        reasons.push(`${names[slot]}: ${reason}`);
      } finally {
        clearTimeout(timer);
      }
    }
    return { reachable: false, reason: capitalise(reasons.join('; ')), cutOff: false };
  }

  async getStatus(options: CallOptions = {}): Promise<AiStatus> {
    options.signal?.throwIfAborted();
    const reasons: string[] = [];
    for (const [slot, endpoint] of this.#endpoints()) {
      const reason = await this.#ping(endpoint, options.signal);
      if (reason === undefined) {
        if (slot === 'local') this.#localDownUntil = 0;
        return { reachable: true, endpoint: slot, model: endpoint.model };
      }
      reasons.push(`${names[slot]}: ${reason}`);
    }
    if (reasons.length === 0) return { reachable: false, reason: 'No AI is set up' };
    return { reachable: false, reason: capitalise(reasons.join('; ')) };
  }

  /** Undefined when the endpoint answers, or why not. */
  async #ping(endpoint: AiEndpoint, caller: AbortSignal | undefined): Promise<string | undefined> {
    const timeoutMs = this.#settings.timeoutSeconds * 1000;
    const signal = this.#signal(timeoutMs, caller);
    try {
      await ping(endpoint, signal);
      return undefined;
    } catch (error) {
      if (caller?.aborted) throw caller.reason;
      if (signal.aborted) return `no answer within ${seconds(timeoutMs)}`;
      if (error instanceof EndpointError) return error.message;
      throw error;
    }
  }
}

/** Scrubs what a person or a tool wrote. The model's own blocks for Anthropic go back as they came. */
const scrubMessage = (message: ChatMessage, secrets: readonly string[]): ChatMessage => {
  switch (message.role) {
    case 'user':
      return { ...message, text: scrubText(message.text, secrets) };
    case 'tool':
      return { ...message, content: scrubText(message.content, secrets) };
    case 'assistant':
      return message;
  }
};

const seconds = (ms: number) => `${String(Math.round(ms / 100) / 10)} s`;
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
