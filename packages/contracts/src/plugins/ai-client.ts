import type { z } from 'zod';
import type { CallOptions } from './common.js';

/** Send only titles, release names, file lists and descriptions. Never keys or disk paths. */
export interface AiRequest<T> {
  system: string;
  prompt: string;
  /** The client sends this as a JSON schema, and checks the answer against it. */
  schema: z.ZodType<T>;
  /** Overrides the client's own timeout. */
  timeoutMs?: number;
}

/** No model is set up, none answered in time, or the answer kept failing the schema. */
export interface AiUnreachable {
  reachable: false;
  reason: string;
}

export interface AiReachable {
  reachable: true;
  endpoint: 'local' | 'frontier';
  model: string;
}

export type AiStatus = AiReachable | AiUnreachable;
export type AiCompletion<T> = (AiReachable & { value: T }) | AiUnreachable;

/** Tries the local model and then the fallback, if one is set. */
export interface AiClient {
  /** Having no AI is an ordinary result, so this rejects only when aborted. */
  complete<T>(request: AiRequest<T>, options?: CallOptions): Promise<AiCompletion<T>>;
  /** Which model would answer now. Rejects only when aborted. */
  getStatus(options?: CallOptions): Promise<AiStatus>;
}
