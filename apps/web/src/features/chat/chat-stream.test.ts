import { describe, expect, it } from 'vitest';
import { readChatEvents, readEventData } from './chat-stream';

const streamOf = (chunks: string[]) => {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
};

const all = async <T>(items: AsyncIterable<T>) => {
  const found: T[] = [];
  for await (const item of items) found.push(item);
  return found;
};

describe('readEventData', () => {
  it('joins events split across chunks, with any line ending', async () => {
    const data = await all(
      readEventData(
        streamOf(['data: {"a"', ':1}\r\n\r', '\ndata: two\rdata: lines\r\r', ': hi\n\n']),
      ),
    );
    expect(data).toEqual(['{"a":1}', 'two\nlines']);
  });

  it('keeps an event the stream ends in the middle of', async () => {
    expect(await all(readEventData(streamOf(['data: last'])))).toEqual(['last']);
  });
});

describe('readChatEvents', () => {
  it('skips events it cannot read or does not know', async () => {
    const events = await all(
      readChatEvents(
        streamOf([
          'data: {"type":"text","text":"Hi"}\n\n',
          'data: not json\n\n',
          'data: {"type":"thinking","text":"hmm"}\n\n',
          'data: {"type":"done","reason":"answered"}\n\n',
        ]),
      ),
    );
    expect(events).toEqual([
      { type: 'text', text: 'Hi' },
      { type: 'done', reason: 'answered' },
    ]);
  });
});
