import { eventStreamTimeoutMs, routes, type ServerEvent } from '../api/index.js';

export interface SubscribeOptions {
  /** Called as the connection comes and goes, to show that live updates are paused. */
  onConnectedChange?: (connected: boolean) => void;
  /** Called when it stops for good, because the server refused, such as after a revoked token. */
  onError?: (error: unknown) => void;
}

type Open = (path: string, init: RequestInit) => Promise<Response>;

const maxDelayMs = 30_000;

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

/** Splits a stream of text into server-sent event fields. An empty field name ends an event. */
async function* readFields(body: ReadableStream<Uint8Array>, onBytes: () => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      onBytes();
      buffer += decoder.decode(value, { stream: true });
      // A \r at the very end may be half of a \r\n, so leave it for the next chunk.
      const lines = buffer.split(/\r\n|\n|\r(?!$)/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const [, name = '', value = ''] = /^([^:]*)(?:: ?(.*))?$/s.exec(line) ?? [];
        // A comment has an empty name too, but the line itself isn't empty.
        if (name !== '' || line === '') yield { name, value };
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

/**
 * Follows the event stream until the returned function is called. Reconnects by itself, with the
 * last event id, waiting longer after each failure.
 */
export const subscribeToEvents = (
  open: Open,
  onEvent: (event: ServerEvent) => void,
  { onConnectedChange, onError }: SubscribeOptions,
): (() => void) => {
  const stop = new AbortController();
  const stopped = () => stop.signal.aborted;

  const run = async () => {
    let lastEventId = '';
    let failures = 0;
    while (!stopped()) {
      const connection = new AbortController();
      const abort = () => {
        connection.abort();
      };
      stop.signal.addEventListener('abort', abort);
      let timer = setTimeout(abort, eventStreamTimeoutMs);
      const keepAlive = () => {
        clearTimeout(timer);
        timer = setTimeout(abort, eventStreamTimeoutMs);
      };
      let connected = false;
      try {
        const response = await open(routes.events.stream.path, {
          headers: {
            Accept: 'text/event-stream',
            ...(lastEventId !== '' && { 'Last-Event-ID': lastEventId }),
          },
          signal: connection.signal,
        });
        if (!response.body) throw new TypeError('the event stream has no body');
        connected = true;
        failures = 0;
        onConnectedChange?.(true);
        let data: string[] = [];
        for await (const { name, value } of readFields(response.body, keepAlive)) {
          if (stopped()) break;
          if (name === 'id') lastEventId = value;
          else if (name === 'data') data.push(value);
          else if (name === '' && data.length > 0) {
            const event = JSON.parse(data.join('\n')) as ServerEvent;
            data = [];
            onEvent(event);
          }
        }
      } catch (error) {
        // Everything but a refusal is worth another try: the server may be restarting.
        const status = error instanceof Error && 'status' in error ? Number(error.status) : 0;
        if (!stopped() && status >= 400 && status < 500 && status !== 408 && status !== 429) {
          stop.abort();
          onError?.(error);
        }
      } finally {
        clearTimeout(timer);
        stop.signal.removeEventListener('abort', abort);
        if (connected) onConnectedChange?.(false);
      }
      if (!stopped()) await wait(Math.min(1000 * 2 ** failures++, maxDelayMs), stop.signal);
    }
  };
  void run();
  return () => {
    stop.abort();
  };
};
