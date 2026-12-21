import type { SpeechLanguageId } from '../stages/postcheck/speech.js';

/** Waits, or rejects with the signal's reason once it aborts. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export const sleep: Sleep = (ms, signal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export interface SpeechThrottleOptions {
  /** The least time from the end of one sample's check to the start of the next. */
  gapMs: number;
  now?: () => number;
  sleep?: Sleep;
}

/**
 * The speech model, kept to one sample at a time with a gap between them, so a library scan leaves
 * the GPU free for other work. Checks of new downloads use the model directly.
 */
export function throttleSpeech(
  model: SpeechLanguageId,
  { gapMs, now = Date.now, sleep: wait = sleep }: SpeechThrottleOptions,
): SpeechLanguageId {
  let lastEnd: number | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  return {
    identify: (sample, options) => {
      const turn = queue.then(async () => {
        if (lastEnd !== undefined) {
          const left = lastEnd + gapMs - now();
          if (left > 0) await wait(left, options?.signal);
        }
        try {
          return await model.identify(sample, options);
        } finally {
          lastEnd = now();
        }
      });
      queue = turn.catch(() => undefined);
      return turn;
    },
  };
}
