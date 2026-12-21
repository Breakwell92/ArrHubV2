import {
  type ChatEvent,
  ChatEventSchema,
  type ChatSend,
  ProblemSchema,
  routes,
} from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { api } from '@/api';
import { getDeviceToken } from '@/api/device-token';

/*
 * POST /api/chat answers with server-sent events, which the typed client can't read, as it parses
 * every answer as one JSON body. So this sends it with fetch, with the same device token, and reads
 * the events itself.
 */

/** Splits server-sent event text into the data of each event. Comments and other fields are skipped. */
export async function* readEventData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // A \r at the very end may be half of a \r\n, so leave it for the next chunk.
      const lines = buffer.split(/\r\n|\n|\r(?!$)/);
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (line === '') {
          if (data.length > 0) yield data.join('\n');
          data = [];
        } else if (line.startsWith('data:')) {
          data.push(line.slice(line.startsWith('data: ') ? 6 : 5));
        }
      }
      if (done) {
        if (data.length > 0) yield data.join('\n');
        return;
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

/** The chat events in a stream. Events this version doesn't know, or can't read, are skipped. */
export async function* readChatEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  for await (const data of readEventData(body)) {
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      continue;
    }
    const parsed = ChatEventSchema.safeParse(json);
    if (parsed.success) yield parsed.data;
  }
}

/**
 * Sends one message, and gives the events of its answer as they come. Rejects with an `ApiError`
 * if the server refuses, such as 409 while another message is being answered.
 */
export async function* sendChatMessage(
  body: ChatSend,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const token = getDeviceToken();
  const response = await fetch(api.url(routes.chat.send.path), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token !== undefined && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const parsed = ProblemSchema.loose().safeParse(await response.json().catch(() => undefined));
    throw new ApiError(
      parsed.success
        ? parsed.data
        : {
            type: 'about:blank',
            title: `HTTP ${String(response.status)}`,
            status: response.status,
          },
    );
  }
  if (!response.body) throw new TypeError('The chat answer has no body');
  yield* readChatEvents(response.body);
}
