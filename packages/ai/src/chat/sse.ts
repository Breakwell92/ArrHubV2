/** One server-sent event: its `event:` name, if any, and its `data:` lines joined. */
export interface SseEvent {
  event: string | undefined;
  data: string;
}

/**
 * Reads server-sent events from a response body, as both API styles stream them. `onBytes` is
 * called whenever bytes arrive, so a caller can tell a slow answer from a stuck one.
 */
export async function* readSse(
  body: ReadableStream<Uint8Array>,
  onBytes: () => void = () => undefined,
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event: string | undefined;
  let data: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onBytes();
      buffer += decoder.decode(value, { stream: true });
      // A \r at the very end may be half of a \r\n, so it waits for the next chunk.
      const lines = buffer.split(/\r\n|\n|\r(?!$)/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line === '') {
          if (data.length > 0) yield { event, data: data.join('\n') };
          event = undefined;
          data = [];
          continue;
        }
        if (line.startsWith(':')) continue;
        const [, name = '', value = ''] = /^([^:]*)(?:: ?(.*))?$/s.exec(line) ?? [];
        if (name === 'event') event = value;
        else if (name === 'data') data.push(value);
      }
    }
    // Some servers end without the last blank line.
    if (buffer.startsWith('data:')) data.push(buffer.replace(/^data: ?/, ''));
    if (data.length > 0) yield { event, data: data.join('\n') };
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}
