import { createServer } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { HttpAiClient } from './client.js';
import type { AiClientSettings } from './client.js';
import type { AiEndpoint } from './endpoint.js';

interface Seen {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown> | undefined;
}
interface Reply {
  status?: number;
  body?: unknown;
  delayMs?: number;
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A model server on loopback. `reply` answers each request in turn. */
const fakeServer = async (reply: (seen: Seen, index: number) => Reply) => {
  const seen: Seen[] = [];
  const timers = new Set<NodeJS.Timeout>();
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      const entry: Seen = {
        method: request.method ?? '',
        path: request.url ?? '',
        headers: request.headers,
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined,
      };
      seen.push(entry);
      const { status = 200, body = {}, delayMs = 0 } = reply(entry, seen.length - 1);
      const timer = setTimeout(() => {
        timers.delete(timer);
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      }, delayMs);
      timers.add(timer);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise((resolve) => {
        for (const timer of timers) clearTimeout(timer);
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, seen };
};

const openAi = (content: string | null): Reply => ({
  body: { choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] },
});
const anthropic = (text: string, stopReason = 'end_turn'): Reply => ({
  body: {
    type: 'message',
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'Considering.' },
      { type: 'text', text },
    ],
    stop_reason: stopReason,
  },
});
const models: Reply = { body: { object: 'list', data: [{ id: 'model' }] } };

const PickSchema = z.strictObject({ pick: z.string(), confidence: z.number().min(0).max(1) });
const pick = JSON.stringify({ pick: 'Film.2020.1080p-GRP', confidence: 0.9 });
const request = {
  system: 'You pick a release.',
  prompt: 'Releases:\n- Film.2020.1080p-GRP',
  schema: PickSchema,
};

const localKey = 'local-secret-key-123';
const frontierKey = 'sk-ant-frontier-secret-key-456';

const local = (url: string, extra: Partial<AiEndpoint> = {}): AiEndpoint => ({
  protocol: 'openai',
  baseUrl: url,
  model: 'qwen3:14b',
  ...extra,
});
const frontier = (url: string): AiEndpoint => ({
  protocol: 'anthropic',
  baseUrl: url,
  model: 'claude-sonnet-5-5',
  apiKey: frontierKey,
});

const client = (settings: Partial<AiClientSettings>, now?: () => number) =>
  new HttpAiClient(
    { fallback: 'none', timeoutSeconds: 5, ...settings },
    now === undefined ? {} : { now },
  );

describe('HttpAiClient with an OpenAI-compatible server', () => {
  it('asks for structured output with a JSON schema, and checks the answer', async () => {
    const server = await fakeServer(() => openAi(pick));
    const answer = await client({ local: local(server.url, { apiKey: localKey }) }).complete(
      request,
    );
    expect(answer).toEqual({
      reachable: true,
      endpoint: 'local',
      model: 'qwen3:14b',
      value: { pick: 'Film.2020.1080p-GRP', confidence: 0.9 },
    });
    const [sent] = server.seen;
    // A bare host gets /v1, as Ollama serves it.
    expect(sent?.path).toBe('/v1/chat/completions');
    expect(sent?.headers.authorization).toBe(`Bearer ${localKey}`);
    expect(sent?.body).toMatchObject({
      model: 'qwen3:14b',
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.prompt },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'answer', schema: { type: 'object', additionalProperties: false } },
      },
    });
  });

  it('keeps a base URL that has its own path', async () => {
    const server = await fakeServer(() => openAi(pick));
    await client({ local: local(`${server.url}/api/v1/`) }).complete(request);
    expect(server.seen[0]?.path).toBe('/api/v1/chat/completions');
  });

  it('scrubs keys, passkeys and folders from what it sends', async () => {
    const server = await fakeServer(() => openAi(pick));
    await client({ local: local(server.url, { apiKey: localKey }) }).complete({
      ...request,
      prompt: [
        'D:\\Media\\Films\\Film (2020)\\Film.2020.mkv',
        '/srv/media/films/Film.2020.mkv',
        'https://indexer.example/api?apikey=indexer-secret-1',
        `http://tracker.example/${'ab'.repeat(16)}/announce`,
        `the key is ${localKey}`,
      ].join('\n'),
    });
    const sent = JSON.stringify(server.seen[0]?.body);
    for (const secret of ['Media', 'srv', 'indexer-secret-1', 'ab'.repeat(16), localKey]) {
      expect(sent).not.toContain(secret);
    }
    expect(sent).toContain('Film.2020.mkv');
  });

  it('falls back to JSON mode for a server that refuses a JSON schema, and remembers', async () => {
    const server = await fakeServer(({ body }) => {
      const format = body?.response_format as { type: string };
      return format.type === 'json_schema'
        ? { status: 400, body: { error: 'nope' } }
        : openAi(pick);
    });
    const ai = client({ local: local(server.url) });
    expect((await ai.complete(request)).reachable).toBe(true);
    const second = server.seen[1]?.body;
    expect(second?.response_format).toEqual({ type: 'json_object' });
    const [system] = second?.messages as { content: string }[];
    expect(system?.content).toContain('"confidence"');

    await ai.complete(request);
    expect(server.seen).toHaveLength(3);
    expect(server.seen[2]?.body?.response_format).toEqual({ type: 'json_object' });
  });

  it('asks again once when the answer fails the schema', async () => {
    const server = await fakeServer((_seen, index) =>
      openAi(index === 0 ? '{"pick": 3}' : `\`\`\`json\n${pick}\n\`\`\``),
    );
    const answer = await client({ local: local(server.url) }).complete(request);
    expect(answer.reachable).toBe(true);
    expect(server.seen).toHaveLength(2);
  });

  it('gives up after a second bad answer, without throwing', async () => {
    const server = await fakeServer((_seen, index) => openAi(index === 0 ? 'not json' : null));
    const answer = await client({ local: local(server.url) }).complete(request);
    expect(answer).toEqual({
      reachable: false,
      reason: 'The local model: its answer did not match the schema twice',
    });
    expect(server.seen).toHaveLength(2);
  });

  it('says a key was refused, without the key or the address', async () => {
    const server = await fakeServer(() => ({ status: 401, body: { error: 'bad key' } }));
    const answer = await client({ local: local(server.url, { apiKey: localKey }) }).complete(
      request,
    );
    expect(answer).toEqual({
      reachable: false,
      reason: 'The local model: the API key was refused',
    });
    expect(JSON.stringify(answer)).not.toContain('127.0.0.1');
  });

  it('is unreachable when nothing listens', async () => {
    const server = await fakeServer(() => openAi(pick));
    const url = server.url;
    await cleanups.pop()?.();
    const answer = await client({ local: local(url) }).complete(request);
    expect(answer.reachable).toBe(false);
    if (!answer.reachable) expect(answer.reason).toMatch(/^The local model: could not connect/);
  });

  it('rejects when the caller aborts', async () => {
    const server = await fakeServer(() => ({ ...openAi(pick), delayMs: 2_000 }));
    const controller = new AbortController();
    const work = client({ local: local(server.url) }).complete(request, {
      signal: controller.signal,
    });
    controller.abort(new Error('stopped'));
    await expect(work).rejects.toThrow('stopped');
  });

  it('has no AI when nothing is set up', async () => {
    const ai = client({});
    expect(await ai.complete(request)).toEqual({ reachable: false, reason: 'No AI is set up' });
    expect(await ai.getStatus()).toEqual({ reachable: false, reason: 'No AI is set up' });
  });
});

describe('HttpAiClient fallback', () => {
  it('times out a busy local model and asks the frontier model through Anthropic', async () => {
    const busy = await fakeServer(() => ({ ...openAi(pick), delayMs: 3_000 }));
    const claude = await fakeServer(() => anthropic(pick));
    const ai = client({
      local: local(busy.url),
      fallback: 'frontier',
      frontier: frontier(claude.url),
      timeoutSeconds: 0.3,
    });
    const answer = await ai.complete(request);
    expect(answer).toMatchObject({
      reachable: true,
      endpoint: 'frontier',
      model: 'claude-sonnet-5-5',
    });

    const [sent] = claude.seen;
    expect(sent?.path).toBe('/v1/messages');
    expect(sent?.headers['x-api-key']).toBe(frontierKey);
    expect(sent?.headers['anthropic-version']).toBe('2026-10-21');
    expect(sent?.body).toMatchObject({
      model: 'claude-sonnet-5-5',
      system: request.system,
      messages: [{ role: 'user', content: request.prompt }],
      output_config: { format: { type: 'json_schema', schema: { type: 'object' } } },
    });
    expect(sent?.body?.max_tokens).toBeGreaterThan(0);
    // Removed from the API, so never sent.
    expect(sent?.body).not.toHaveProperty('temperature');
  });

  it('goes straight to the fallback for a while after the local model gave no answer', async () => {
    let time = 1_000_000;
    const busy = await fakeServer(() => ({ ...openAi(pick), delayMs: 3_000 }));
    const claude = await fakeServer(() => anthropic(pick));
    const ai = client(
      {
        local: local(busy.url),
        fallback: 'frontier',
        frontier: frontier(claude.url),
        timeoutSeconds: 0.3,
      },
      () => time,
    );
    await ai.complete(request);
    await ai.complete(request);
    expect(busy.seen).toHaveLength(1);
    expect(claude.seen).toHaveLength(2);
    time += 61_000;
    await ai.complete(request);
    expect(busy.seen).toHaveLength(2);
  });

  it('falls back when the local answer keeps failing the schema', async () => {
    const confused = await fakeServer(() => openAi('{"pick": 3}'));
    const claude = await fakeServer(() => anthropic(pick));
    const answer = await client({
      local: local(confused.url),
      fallback: 'frontier',
      frontier: frontier(claude.url),
    }).complete(request);
    expect(answer).toMatchObject({ reachable: true, endpoint: 'frontier' });
    expect(confused.seen).toHaveLength(2);
  });

  it('treats an Anthropic refusal as a bad answer', async () => {
    const claude = await fakeServer(() => anthropic('{}', 'refusal'));
    const answer = await client({ fallback: 'frontier', frontier: frontier(claude.url) }).complete(
      request,
    );
    expect(answer).toEqual({
      reachable: false,
      reason: 'The frontier model: its answer did not match the schema twice',
    });
  });

  it('names both failures when neither answers', async () => {
    const down = await fakeServer(() => ({ status: 503 }));
    const claude = await fakeServer(() => ({ status: 529 }));
    const answer = await client({
      local: local(down.url),
      fallback: 'frontier',
      frontier: frontier(claude.url),
    }).complete(request);
    expect(answer).toEqual({
      reachable: false,
      reason: 'The local model: it is busy; the frontier model: it is busy',
    });
  });

  it('ignores a frontier endpoint while the fallback is off', async () => {
    const claude = await fakeServer(() => anthropic(pick));
    const answer = await client({ fallback: 'none', frontier: frontier(claude.url) }).complete(
      request,
    );
    expect(answer.reachable).toBe(false);
    expect(claude.seen).toHaveLength(0);
  });
});

describe('HttpAiClient.getStatus', () => {
  it('says the local model is in use when it answers, without generating anything', async () => {
    const server = await fakeServer(() => models);
    const status = await client({ local: local(server.url) }).getStatus();
    expect(status).toEqual({ reachable: true, endpoint: 'local', model: 'qwen3:14b' });
    expect(server.seen.map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /v1/models']);
  });

  it('says the frontier model is in use when the local one is off', async () => {
    const down = await fakeServer(() => ({ status: 502 }));
    const claude = await fakeServer(() => models);
    const status = await client({
      local: local(down.url),
      fallback: 'frontier',
      frontier: frontier(claude.url),
    }).getStatus();
    expect(status).toEqual({ reachable: true, endpoint: 'frontier', model: 'claude-sonnet-5-5' });
    expect(claude.seen[0]?.headers['x-api-key']).toBe(frontierKey);
  });

  it('says why nothing answers', async () => {
    const down = await fakeServer(() => ({ status: 500 }));
    expect(await client({ local: local(down.url) }).getStatus()).toEqual({
      reachable: false,
      reason: 'The local model: it answered with HTTP 500',
    });
  });
});
