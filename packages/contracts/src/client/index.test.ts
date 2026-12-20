import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { LibraryTitleDetail, ServerEvent } from '../api/index.js';
import { ApiError, createClient } from './index.js';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

const setup = (...responses: (() => Response)[]) => {
  const fetch = vi.fn<typeof globalThis.fetch>(() => {
    const next = responses.length > 1 ? responses.shift() : responses[0];
    if (!next) throw new Error('unexpected request');
    return Promise.resolve(next());
  });
  const request = (index: number) => {
    const [url, init] = fetch.mock.calls[index] ?? [];
    return { url, init, headers: new Headers(init?.headers) };
  };
  return { fetch, request };
};

const titleId = '00000001-0000-4000-8000-000000000001';

describe('createClient', () => {
  it('builds the request from the route', async () => {
    const { fetch, request } = setup(() => json({ items: [], total: 0 }));
    let token: string | undefined = undefined;
    const client = createClient({ baseUrl: 'http://nas:4848/', token: () => token, fetch });
    await client.library.list({ query: { mediaType: ['film', 'anime'], search: 'a&b' } });
    expect(request(0).url).toBe(
      'http://nas:4848/api/library?mediaType=film&mediaType=anime&search=a%26b',
    );
    expect(request(0).headers.has('authorization')).toBe(false);

    token = 'secret';
    await client.library.update({ params: { titleId }, body: { monitored: false } });
    expect(request(1)).toMatchObject({
      url: `http://nas:4848/api/library/${titleId}`,
      init: { method: 'PATCH', body: '{"monitored":false}' },
    });
    expect(request(1).headers.get('authorization')).toBe('Bearer secret');
    expect(request(1).headers.get('content-type')).toBe('application/json');
  });

  it('answers undefined for an empty response', async () => {
    const { fetch } = setup(() => new Response(null, { status: 204 }));
    const client = createClient({ fetch });
    await expect(client.library.remove({ params: { titleId } })).resolves.toBeUndefined();
  });

  it('rejects with the problem, or one made from the status', async () => {
    const problem = { type: 'about:blank', title: 'Not found', status: 404, added: 'later' };
    const { fetch } = setup(
      () => json(problem, 404),
      () => new Response('<html>', { status: 502, statusText: 'Bad Gateway' }),
    );
    const client = createClient({ fetch });
    const failed = client.system.status();
    await expect(failed).rejects.toBeInstanceOf(ApiError);
    await expect(failed).rejects.toMatchObject({ status: 404, message: 'Not found', problem });
    await expect(client.system.status()).rejects.toMatchObject({
      problem: { type: 'about:blank', title: 'Bad Gateway', status: 502 },
    });
  });

  it('takes its types from the routes', () => {
    const client = createClient();
    expectTypeOf(client.library.get).returns.resolves.toEqualTypeOf<LibraryTitleDetail>();
    expectTypeOf(client.library.get).parameter(0).toExtend<{ params: { titleId: string } }>();
    expectTypeOf(client.files).not.toHaveProperty('stream');
    expectTypeOf(client.library.list).toBeCallableWith();
    expectTypeOf<Parameters<typeof client.library.get>>().not.toEqualTypeOf<[]>();
  });
});

describe('subscribe', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const stream = (chunks: string[], end = true) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
          if (end) controller.close();
        },
      }),
    );

  it('reads events however they are cut up, and resumes from the last id', async () => {
    vi.useFakeTimers();
    const { fetch, request } = setup(
      () =>
        stream([
          'id: 1\n\n: heart',
          'beat\n\nid: 2\r',
          '\ndata: {"type":\r\ndata: "resync"}\r\n\r\nda',
          'ta: {"type":"disk_space","disks":[]}\n\ndata: {"cut',
        ]),
      () => stream([], false),
    );
    const events: ServerEvent[] = [];
    const states: boolean[] = [];
    const stop = createClient({ token: 't', fetch }).subscribe((event) => events.push(event), {
      onConnectedChange: (connected) => states.push(connected),
    });
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    expect(events).toEqual([{ type: 'resync' }, { type: 'disk_space', disks: [] }]);
    expect(request(0).headers.has('last-event-id')).toBe(false);
    expect(request(0).headers.get('authorization')).toBe('Bearer t');
    expect(request(1).headers.get('last-event-id')).toBe('2');
    expect(states.slice(0, 3)).toEqual([true, false, true]);
  });

  it('waits longer after each failure', async () => {
    vi.useFakeTimers();
    const { fetch } = setup(() => json({}, 503));
    const stop = createClient({ fetch }).subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up when the server refuses the token', async () => {
    vi.useFakeTimers();
    const { fetch } = setup(() => json({}, 401));
    const onError = vi.fn();
    createClient({ fetch }).subscribe(() => undefined, { onError });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 401 }));
  });

  it('reconnects when the stream goes quiet', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>((_, init) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start: (controller) => {
              init?.signal?.addEventListener('abort', () => {
                controller.error(new Error('aborted'));
              });
            },
          }),
        ),
      ),
    );
    const stop = createClient({ fetch }).subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(44_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_001);
    expect(fetch).toHaveBeenCalledTimes(2);
    stop();
  });
});
